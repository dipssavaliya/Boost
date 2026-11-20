import pytest

from boost.captures import service as captures
from boost.speech import engine
from boost.speech.engine import Segment, Transcript


@pytest.fixture(autouse=True)
def run_now(monkeypatch):
    monkeypatch.setattr(captures, "submit", lambda fn, *args: fn(*args))


def test_text_capture_and_task(ruth, clock_at):
    clock_at("2026-10-22T09:32")
    cap = ruth.post(
        "/api/captures",
        data={"kind": "text", "note": "Ask Priya about staging access before the demo", "app": "Visual Studio Code"},
    ).json()
    assert cap["minute"] == 9 * 60 + 32 and cap["day"] == "2026-10-22" and cap["app"] == "Visual Studio Code"
    made = ruth.post(f"/api/captures/{cap['id']}/task", json={}).json()
    task = ruth.get(f"/api/tasks/{made['taskId']}").json()
    assert task["title"] == "Ask Priya about staging access before the demo" and task["source"] == "capture"
    again = ruth.post(f"/api/captures/{cap['id']}/task", json={}).json()
    assert again["taskId"] == made["taskId"]
    assert ruth.post("/api/captures", data={"kind": "text", "note": "  "}).status_code == 400


def test_screenshot_file_and_delete(ruth, clock_at):
    clock_at("2026-10-22T10:05")
    png = b"\x89PNG\r\n\x1a\nfake"
    cap = ruth.post(
        "/api/captures",
        data={"kind": "screenshot", "note": "Chart labels overlap on small screens"},
        files={"file": ("shot.png", png, "image/png")},
    ).json()
    assert cap["hasFile"] is True
    assert ruth.get(f"/api/captures/{cap['id']}/file").content == png
    made = ruth.post(f"/api/captures/{cap['id']}/task", json={"title": "Fix chart labels"}).json()
    assert ruth.get(f"/api/tasks/{made['taskId']}").json()["title"] == "Fix chart labels"
    assert (
        ruth.post(
            "/api/captures", data={"kind": "screenshot"}, files={"file": ("x.exe", b"MZ", "application/x-msdownload")}
        ).status_code
        == 400
    )
    assert ruth.delete(f"/api/captures/{cap['id']}").status_code == 204
    assert ruth.get(f"/api/captures/{cap['id']}/file").status_code == 404


def test_files_from_the_computer(ruth, clock_at):
    clock_at("2026-10-22T10:05")
    # A phone voice memo (.m4a), a song-style .mp3 and an .mp4 video can be added, not only recordings.
    for kind, name, mime in (
        ("audio", "memo.m4a", "audio/x-m4a"),
        ("audio", "standup.mp3", "audio/mpeg"),
        ("video", "bug.mp4", "video/mp4"),
        ("screenshot", "board.jpg", "image/jpeg"),
    ):
        res = ruth.post("/api/captures", data={"kind": kind, "duration": "12"}, files={"file": (name, b"bytes", mime)})
        assert res.status_code == 201, (name, res.text)
        assert ruth.get(f"/api/captures/{res.json()['id']}/file").content == b"bytes"


def test_voice_note_is_written_down(ruth, clock_at, monkeypatch):
    clock_at("2026-10-22T10:09")
    monkeypatch.setattr(engine, "available", lambda: True)
    monkeypatch.setattr(
        engine,
        "transcribe",
        lambda path, batched=True, **k: Transcript(
            [Segment(0, 3, "Remember the client wants the export as a PDF, not a spreadsheet.")], 24.0, "en"
        ),
    )
    cap = ruth.post(
        "/api/captures",
        data={"kind": "audio", "duration": "24"},
        files={"file": ("voice.webm", b"webm-bytes", "audio/webm")},
    ).json()
    day = ruth.get("/api/captures", params={"day": "2026-10-22"}).json()
    saved = next(c for c in day["captures"] if c["id"] == cap["id"])
    assert saved["transcript"].startswith("Remember the client") and saved["transcribing"] is False
    assert saved["durationSec"] == 24.0


def test_days_and_privacy(ruth, client, clock_at):
    clock_at("2026-10-21T15:00")
    ruth.post("/api/captures", data={"kind": "text", "note": "Yesterday's thought"})
    clock_at("2026-10-22T09:00")
    ruth.post("/api/captures", data={"kind": "text", "note": "Today's thought"})
    today = ruth.get("/api/captures").json()
    assert today["day"] == "2026-10-22" and today["earlierDay"] == "2026-10-21" and today["laterDay"] is None
    yesterday = ruth.get("/api/captures", params={"day": "2026-10-21"}).json()
    assert [c["note"] for c in yesterday["captures"]] == ["Yesterday's thought"] and yesterday[
        "laterDay"
    ] == "2026-10-22"
    client.headers.update({"Authorization": "Bearer priya"})
    assert client.get("/api/captures").json()["captures"] == []


def test_captures_and_the_task_being_focused_on(ruth, client, clock_at):
    clock_at("2026-10-22T10:00")
    task = ruth.post("/api/tasks", json={"title": "Fix the chart labels"}).json()
    ruth.post("/api/focus/start", json={"taskId": task["id"]}, headers={"X-Boost-Watcher": "focus:tab-one"})
    clock_at("2026-10-22T10:10")
    cap = ruth.post("/api/captures", data={"kind": "text", "note": "Labels overlap below 400px"}).json()
    assert cap["focusTaskId"] == task["id"] and cap["focusTitle"] == "Fix the chart labels" and cap["taskId"] is None
    added = ruth.post(f"/api/captures/{cap['id']}/attach", json={"taskId": task["id"]}).json()
    assert (
        added["taskId"] == task["id"] and added["taskHow"] == "added" and added["taskTitle"] == "Fix the chart labels"
    )
    linked = ruth.get(f"/api/captures/for-task/{task['id']}").json()
    assert [c["note"] for c in linked] == ["Labels overlap below 400px"]
    edited = ruth.patch(f"/api/captures/{cap['id']}", json={"note": "Labels overlap below 400px wide"}).json()
    assert edited["note"].endswith("wide")
    assert ruth.post(f"/api/captures/{cap['id']}/attach", json={"taskId": "nope"}).status_code == 404
    # Someone else's task can't be used, or read through captures.
    client.headers.update({"Authorization": "Bearer priya"})
    assert client.get(f"/api/captures/for-task/{task['id']}").status_code == 404
    # A paused timer isn't "being focused on".
    client.headers.update({"Authorization": "Bearer ruth"})
    ruth.post("/api/focus/pause")
    later = ruth.post("/api/captures", data={"kind": "text", "note": "Another thought"}).json()
    assert later["focusTaskId"] is None


def test_delete_at_once_with_undo(ruth, clock_at, store):
    from boost.jobs.runner import tidy_old_data

    clock_at("2026-10-22T10:05")
    png = b"\x89PNG\r\n\x1a\nfake"
    cap = ruth.post("/api/captures", data={"kind": "screenshot"}, files={"file": ("s.png", png, "image/png")}).json()
    note = ruth.post("/api/captures", data={"kind": "text", "note": "Keep me"}).json()
    assert ruth.delete(f"/api/captures/{cap['id']}").status_code == 204
    assert [c["id"] for c in ruth.get("/api/captures").json()["captures"]] == [note["id"]]
    assert ruth.get(f"/api/captures/{cap['id']}/file").status_code == 404
    assert all(c["id"] != cap["id"] for c in ruth.get("/api/today").json()["captures"])
    restored = ruth.post(f"/api/captures/{cap['id']}/restore").json()
    assert restored["id"] == cap["id"] and ruth.get(f"/api/captures/{cap['id']}/file").content == png
    # Deleted for good by the tidy-up, ten minutes later, file and all.
    ruth.delete(f"/api/captures/{cap['id']}")
    profile = store.get("users/ruth")
    moment = clock_at("2026-10-22T10:20")
    tidy_old_data(store, "ruth", profile, moment)
    assert store.get(f"users/ruth/captures/{cap['id']}") is None
    assert store.get(f"users/ruth/captures/{note['id']}") is not None
    assert ruth.post(f"/api/captures/{cap['id']}/restore").status_code == 404


def test_tidy_keeps_captures_of_open_tasks(ruth, clock_at, store):
    from boost.jobs.runner import tidy_old_data

    clock_at("2026-09-01T10:00")
    task = ruth.post("/api/tasks", json={"title": "Write the report"}).json()
    linked = ruth.post("/api/captures", data={"kind": "text", "note": "Use the Q3 numbers"}).json()
    ruth.post(f"/api/captures/{linked['id']}/attach", json={"taskId": task["id"]})
    loose = ruth.post("/api/captures", data={"kind": "text", "note": "Old thought"}).json()
    moment = clock_at("2026-10-22T10:00")
    tidy_old_data(store, "ruth", store.get("users/ruth"), moment)
    assert store.get(f"users/ruth/captures/{linked['id']}") is not None
    assert store.get(f"users/ruth/captures/{loose['id']}") is None


def test_voice_notes_always_finish(ruth, clock_at, monkeypatch):
    clock_at("2026-10-22T10:09")
    monkeypatch.setattr(engine, "available", lambda: True)
    monkeypatch.setattr(captures, "submit", lambda fn, *args: None)  # the background writer never ran
    cap = ruth.post(
        "/api/captures", data={"kind": "audio", "duration": "8"}, files={"file": ("v.webm", b"webm", "audio/webm")}
    ).json()
    assert cap["transcribing"] is True and cap["transcribeFailed"] is False
    clock_at("2026-10-22T10:20")
    stuck = ruth.get("/api/captures").json()["captures"][0]
    assert stuck["transcribing"] is False and stuck["transcribeFailed"] is True
    monkeypatch.setattr(
        engine, "transcribe", lambda path, batched=True, **k: Transcript([Segment(0, 2, "Call Sam back.")], 8.0, "en")
    )
    again = ruth.post(f"/api/captures/{cap['id']}/transcribe").json()
    assert again["transcript"] == "Call Sam back." and again["transcribeFailed"] is False
    text = ruth.post("/api/captures", data={"kind": "text", "note": "Not a voice note"}).json()
    res = ruth.post(f"/api/captures/{text['id']}/transcribe")
    assert res.status_code == 400 and res.json()["error"]["code"] == "not_voice"


def test_days_with_captures_for_the_calendar(ruth, clock_at, store):
    for moment in ("2026-10-02T09:00", "2026-10-02T11:00", "2026-10-15T09:00", "2026-11-01T09:00"):
        clock_at(moment)
        ruth.post("/api/captures", data={"kind": "text", "note": f"Thought at {moment}"})
    days = ruth.get("/api/captures/days", params={"start": "2026-10-01", "end": "2026-11-01"}).json()
    assert days["days"] == [{"day": "2026-10-02", "count": 2}, {"day": "2026-10-15", "count": 1}]
    store.reset_counts()
    day = ruth.get("/api/captures", params={"day": "2026-10-15"}).json()
    assert day["earlierDay"] == "2026-10-02" and day["laterDay"] == "2026-11-01"
    assert store.reads < 10
