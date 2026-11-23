"""How Boost runs when hosted: recordings sent straight to storage, a bucket instead of a folder,
long work in a Cloud Run Job, and the website served by the same server."""

import io
import shutil
from pathlib import Path

import pytest

from boost.config import get_settings
from boost.files import storage
from boost.meetings import service as meetings
from boost.speech import engine
from boost.speech.engine import Segment, Transcript

SPOKEN = [Segment(1, 6, "Ruth, can you send the export by Friday?"), Segment(7, 12, "Thanks, everyone.")]


@pytest.fixture(autouse=True)
def quick_meetings(monkeypatch):
    monkeypatch.setattr(meetings, "submit", lambda kind, fn, *args: fn(*args))
    seen = {}

    def fake_transcribe(path, on_progress=None, batched=True, on_start=None, **_):
        seen["path"] = path
        seen["bytes"] = Path(path).read_bytes()
        return Transcript(SPOKEN, 12.0, "en")

    monkeypatch.setattr(engine, "transcribe", fake_transcribe)
    return seen


def start(client, size=11, **extra):
    body = {
        "fileName": "standup.m4a",
        "size": size,
        "contentType": "audio/mp4",
        "title": "Standup",
        "date": "2026-10-21",
        "consent": True,
        **extra,
    }
    return client.post("/api/meetings/uploads", json=body)


def test_upload_in_three_steps_without_a_bucket(ruth, quick_meetings):
    res = start(ruth)
    assert res.status_code == 201
    meeting, target = res.json()["meeting"], res.json()["upload"]
    assert meeting["status"] == "uploading" and meeting["audioKept"] is False
    assert target == {
        "url": f"/api/meetings/{meeting['id']}/file",
        "method": "PUT",
        "headers": {"Content-Type": "audio/mp4"},
        "direct": False,
    }
    # Not sent yet: nothing to start.
    assert ruth.post(f"/api/meetings/{meeting['id']}/uploaded").status_code == 400
    assert ruth.put(target["url"], content=b"audio bytes", headers={"Content-Type": "audio/mp4"}).status_code == 204
    ready = ruth.post(f"/api/meetings/{meeting['id']}/uploaded").json()
    assert ready["status"] == "ready" and ready["summary"]
    assert quick_meetings["bytes"] == b"audio bytes"
    # Sending the file twice is refused, and the recording is removed after the notes (audio not kept).
    assert ruth.put(target["url"], content=b"again").status_code == 400
    assert not list((get_settings().files_dir / "ruth" / "meetings").glob(f"{meeting['id']}.*"))


def test_upload_checks_before_anything_is_sent(ruth, monkeypatch):
    assert start(ruth, consent=False).status_code == 400
    assert start(ruth, fileName="notes.pdf").status_code == 400
    assert start(ruth, size=0).status_code == 400
    monkeypatch.setattr(get_settings(), "max_upload_mb", 1)
    assert start(ruth, size=2 * 1024 * 1024).status_code == 413


def test_a_file_bigger_than_announced_is_stopped(ruth, monkeypatch):
    monkeypatch.setattr(get_settings(), "max_upload_mb", 1)
    meeting = start(ruth, size=10).json()["meeting"]
    res = ruth.put(f"/api/meetings/{meeting['id']}/file", content=b"x" * (1024 * 1024 + 10))
    assert res.status_code == 413


def test_unfinished_uploads_are_cleared(ruth, store, clock_at):
    clock_at("2026-10-21T09:00")
    meeting = start(ruth).json()["meeting"]
    clock_at("2026-10-22T09:00")
    later = ruth.get(f"/api/meetings/{meeting['id']}").json()
    assert later["status"] == "failed" and "didn't finish" in later["error"]


# ---------- a Cloud Storage bucket instead of a folder ----------
class FakeBlob:
    def __init__(self, bucket, name):
        self.bucket, self.name = bucket, name

    @property
    def size(self):
        return len(self.bucket.data[self.name])

    def upload_from_filename(self, path, content_type=None):
        self.bucket.data[self.name] = Path(path).read_bytes()

    def download_to_filename(self, path):
        if self.name not in self.bucket.data:
            raise FileNotFoundError(self.name)
        Path(path).write_bytes(self.bucket.data[self.name])

    def open(self, mode="rb"):
        return io.BytesIO(self.bucket.data[self.name])

    def delete(self):
        self.bucket.data.pop(self.name, None)

    def generate_signed_url(self, **kwargs):
        self.bucket.signed.append(kwargs)
        return f"https://storage.example/{self.name}?signed"


class FakeBucket:
    def __init__(self):
        self.data: dict[str, bytes] = {}
        self.signed: list[dict] = []

    def blob(self, name):
        return FakeBlob(self, name)

    def get_blob(self, name):
        return FakeBlob(self, name) if name in self.data else None

    def list_blobs(self, prefix=""):
        return [FakeBlob(self, n) for n in list(self.data) if n.startswith(prefix)]


class FakeCredentials:
    valid = True
    token = "token"
    service_account_email = "boost@project.iam.gserviceaccount.com"


@pytest.fixture
def bucket(monkeypatch, tmp_path):
    fake = FakeBucket()
    monkeypatch.setattr(get_settings(), "storage_bucket", "boost-files")
    monkeypatch.setattr(get_settings(), "files_dir", tmp_path)
    monkeypatch.setattr(storage, "_bucket", lambda: fake)
    import google.auth

    monkeypatch.setattr(google.auth, "default", lambda scopes=None: (FakeCredentials(), "project"))
    return fake


def test_recordings_go_straight_to_the_bucket(ruth, bucket, quick_meetings, tmp_path):
    body = start(ruth).json()
    meeting, target = body["meeting"], body["upload"]
    key = f"ruth/meetings/{meeting['id']}.m4a"
    assert target["direct"] is True and target["url"] == f"https://storage.example/{key}?signed"
    signed = bucket.signed[0]
    assert signed["method"] == "PUT" and signed["content_type"] == "audio/mp4" and signed["version"] == "v4"
    assert signed["service_account_email"] == "boost@project.iam.gserviceaccount.com"
    # The browser sends the file to the bucket (here: put it there), then says it's done.
    bucket.data[key] = b"audio in the bucket"
    ready = ruth.post(f"/api/meetings/{meeting['id']}/uploaded").json()
    assert ready["status"] == "ready"
    assert quick_meetings["bytes"] == b"audio in the bucket"
    # The audio isn't kept, and the copy made for speech to text is gone too.
    assert key not in bucket.data and not list(tmp_path.rglob("*.m4a"))


def test_files_people_add_are_kept_in_the_bucket(ruth, bucket, tmp_path):
    res = ruth.post(
        "/api/support/files",
        data={"kind": "notes", "tags": ""},
        files={"file": ("plan.txt", b"Step one\\nStep two", "text/plain")},
    )
    assert res.status_code == 201, res.text
    file = res.json()
    assert any(k.startswith("ruth/files/") for k in bucket.data) and not list(tmp_path.rglob("*.txt"))
    assert ruth.get(f"/api/support/files/{file['id']}/preview").status_code == 200
    assert not list(tmp_path.rglob("*.txt"))  # the copy for the preview is removed
    download = ruth.get(f"/api/support/files/{file['id']}/download")
    assert download.status_code == 200 and download.content == b"Step one\\nStep two"


# ---------- long work in a Cloud Run Job ----------
def test_cloud_run_job_starts_for_each_recording(ruth, store, monkeypatch):
    from boost.common import cloud_jobs

    calls = []

    class Response:
        status_code = 200
        text = ""

        def json(self):
            return {"metadata": {"name": "executions/boost-worker-abc"}}

    monkeypatch.setattr(get_settings(), "meeting_runner", "cloud-run-job")
    monkeypatch.setattr(get_settings(), "worker_region", "northamerica-northeast2")
    monkeypatch.setattr(get_settings(), "google_cloud_project", "boost-prod")
    monkeypatch.setattr(cloud_jobs, "_token", lambda: "token")
    monkeypatch.setattr(cloud_jobs.httpx, "post", lambda url, **kw: calls.append((url, kw)) or Response())

    meeting = start(ruth).json()["meeting"]
    ruth.put(f"/api/meetings/{meeting['id']}/file", content=b"audio")
    started = ruth.post(f"/api/meetings/{meeting['id']}/uploaded").json()
    assert started["status"] == "uploaded"  # the job does the work, not this server
    url, kw = calls[0]
    assert (
        url
        == "https://run.googleapis.com/v2/projects/boost-prod/locations/northamerica-northeast2/jobs/boost-worker:run"
    )
    assert kw["json"]["overrides"]["containerOverrides"][0]["args"] == ["meeting", "ruth", meeting["id"]]
    assert kw["headers"]["Authorization"] == "Bearer token"

    # What the job runs: the same processing, from the command line.
    from boost import worker
    from boost.store import get_store

    monkeypatch.setattr(worker, "get_store", lambda: store)
    assert worker.main(["meeting", "ruth", meeting["id"]]) == 0
    assert ruth.get(f"/api/meetings/{meeting['id']}").json()["status"] == "ready"
    assert get_store  # imported for clarity of what the worker uses


def test_a_job_that_cant_start_says_so(ruth, monkeypatch):
    from boost.common import cloud_jobs

    class Refused:
        status_code = 403
        text = "Permission denied"

    monkeypatch.setattr(get_settings(), "meeting_runner", "cloud-run-job")
    monkeypatch.setattr(get_settings(), "worker_region", "northamerica-northeast2")
    monkeypatch.setattr(cloud_jobs, "_token", lambda: "token")
    monkeypatch.setattr(cloud_jobs.httpx, "post", lambda url, **kw: Refused())
    meeting = start(ruth).json()["meeting"]
    ruth.put(f"/api/meetings/{meeting['id']}/file", content=b"audio")
    failed = ruth.post(f"/api/meetings/{meeting['id']}/uploaded").json()
    assert failed["status"] == "failed" and "Try again" in failed["error"]


def test_worker_runs_scheduled_jobs_once(store, monkeypatch, capsys):
    from boost import worker

    monkeypatch.setattr(worker, "get_store", lambda: store)
    assert worker.main(["jobs"]) == 0
    assert '"users": 0' in capsys.readouterr().out


# ---------- one server for the website and the API ----------
def test_the_website_is_served_with_the_api(tmp_path, monkeypatch, store):
    from fastapi.testclient import TestClient

    from boost.main import create_app

    site = tmp_path / "dist"
    (site / "assets").mkdir(parents=True)
    (site / "index.html").write_text("<!doctype html><title>Boost</title>")
    (site / "assets" / "app.js").write_text("console.log(1)")
    monkeypatch.setattr(get_settings(), "web_dir", site)
    monkeypatch.setattr(get_settings(), "firebase_web_api_key", "web-key")
    monkeypatch.setattr(get_settings(), "firebase_auth_domain", "boost.example")
    client = TestClient(create_app())
    assert client.get("/").text.startswith("<!doctype html>")
    assert client.get("/tasks/abc").text.startswith("<!doctype html>")  # pages are handled by the website
    assert client.get("/assets/app.js").text == "console.log(1)"
    assert client.get("/api/nothing-here").status_code == 404  # the API still says what's missing
    config = client.get("/api/web-config.js")
    assert config.headers["content-type"].startswith("application/javascript")
    assert '"apiKey": "web-key"' in config.text and '"useEmulators": false' in config.text
    minutes = get_settings().idle_sign_out_minutes
    assert f'"idleMinutes": {minutes}' in config.text  # the sign-out time reaches the website
    shutil.rmtree(site)


def test_three_step_upload_keeps_the_description(ruth, quick_meetings):
    meeting = start(ruth, description="Daily standup with the data team").json()["meeting"]
    assert meeting["description"] == "Daily standup with the data team"
    assert ruth.get("/api/meetings", params={"q": "data team"}).json()[0]["id"] == meeting["id"]
