import pytest

from boost.assistant import service as helper
from boost.meetings import service as meetings
from boost.speech import engine
from boost.speech.engine import NoSpeech, Segment, Transcript

SPOKEN = [
    Segment(2, 9, "Okay, let's get started. The main goal this quarter is the analytics dashboard."),
    Segment(9.5, 14, "Ruth, can you finish the export feature by Friday?"),
    Segment(17, 22, "Ha, at this rate we'll be doing the demo on New Year's Eve."),
    Segment(30, 36, "The release is planned for the week of November 16."),
]


@pytest.fixture(autouse=True)
def run_jobs_now(monkeypatch):
    """Background jobs run straight away, and speech to text returns a fixed transcript."""
    monkeypatch.setattr(meetings, "submit", lambda kind, fn, *args: fn(*args))

    def fake_transcribe(path, on_progress=None, batched=True, on_start=None, **_):
        if on_start:
            on_start(40.0)
        if on_progress:
            on_progress(50)
        return Transcript(SPOKEN, 40.0, "en")

    monkeypatch.setattr(engine, "transcribe", fake_transcribe)


def upload(client, **form):
    data = {"title": "Q4 planning", "date": "2026-10-21", "notes": "true", "tone": "true", "consent": "true", **form}
    files = {"file": ("q4.m4a", b"fake audio bytes", "audio/mp4")}
    return client.post("/api/meetings", data=data, files=files)


def test_upload_needs_consent(ruth):
    res = upload(ruth, consent="false")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "no_consent"


def test_upload_checks_file_type(ruth):
    res = ruth.post(
        "/api/meetings",
        data={"title": "x", "consent": "true"},
        files={"file": ("notes.pdf", b"%PDF", "application/pdf")},
    )
    assert res.status_code == 400
    assert "MP3" in res.json()["error"]["message"]


def test_upload_makes_notes_with_built_in_rules(ruth):
    res = upload(ruth)
    assert res.status_code == 201
    meeting = ruth.get(f"/api/meetings/{res.json()['id']}").json()
    assert meeting["status"] == "ready"
    assert meeting["durationSec"] == 40.0
    assert meeting["madeBy"] == "rules"
    assert "analytics dashboard" in " ".join(meeting["summary"])
    action = next(a for a in meeting["actions"] if "export" in a["text"])
    assert action["owner"] == "you" and action["due"] is not None
    assert meeting["audioKept"] is False  # audio is deleted after processing by default
    assert all(p["tone"] is None for p in meeting["paragraphs"])  # tone labels need the AI helper
    notices = ruth.get("/api/notices").json()
    assert notices[0]["title"] == "Notes ready: Q4 planning" and notices[0]["link"] == f"/meetings/{meeting['id']}"


def test_keep_audio_and_delete_it_later(ruth):
    meeting = upload(ruth, keepAudio="true").json()
    assert ruth.get(f"/api/meetings/{meeting['id']}").json()["audioKept"] is True
    assert ruth.delete(f"/api/meetings/{meeting['id']}/audio").json()["audioKept"] is False


def test_no_speech_shows_a_plain_error_and_try_again(ruth, monkeypatch):
    def silent(path, on_progress=None, batched=True, on_start=None, **_):
        raise NoSpeech()

    monkeypatch.setattr(engine, "transcribe", silent)
    meeting = upload(ruth, keepAudio="true").json()
    failed = ruth.get(f"/api/meetings/{meeting['id']}").json()
    assert failed["status"] == "failed"
    assert "couldn't hear any speech" in failed["error"]
    monkeypatch.setattr(engine, "transcribe", lambda path, **kw: Transcript(SPOKEN, 40.0, "en"))
    again = ruth.post(f"/api/meetings/{meeting['id']}/retry").json()
    assert again["status"] == "ready" and again["error"] is None


def test_tone_radar_and_notes_with_ai(ruth, monkeypatch):
    ruth.patch("/api/me", json={"aiHelper": True})
    monkeypatch.setattr(helper, "ai_available", lambda: True)

    def fake_ai(system, prompt, temperature=0.3, timeout=60.0):
        assert "Ruth" in prompt
        return {
            "summary": ["The main goal this quarter is the analytics dashboard."],
            "actions": [{"text": "Finish the export feature", "owner": "you", "due": "2026-10-23"}],
            "tone": [
                {"p": 0, "label": "directive", "sure": True, "why": "A clear request with a date."},
                {"p": 1, "label": "joking", "sure": True, "why": "Nobody plans a demo on New Year's Eve."},
                {"p": 9, "label": "joking", "sure": True, "why": "out of range"},
                {"p": 2, "label": "angry", "sure": True, "why": "not a label"},
            ],
        }

    monkeypatch.setattr(helper, "ask_json", fake_ai)
    meeting = upload(ruth).json()
    meeting = ruth.get(f"/api/meetings/{meeting['id']}").json()
    assert meeting["madeBy"] == "ai" and meeting["toneAvailable"] is True
    tones = [p["tone"]["label"] if p["tone"] else None for p in meeting["paragraphs"]]
    assert tones[0] == "directive" and tones[1] == "joking"
    assert len([t for t in tones if t]) == 2


def test_tone_labels_can_be_made_later_after_turning_on_the_ai_helper(ruth, monkeypatch):
    meeting = upload(ruth, tone="false").json()  # the AI helper was off, so no tone labels were asked for
    assert ruth.get(f"/api/meetings/{meeting['id']}").json()["madeBy"] == "rules"
    ruth.patch("/api/me", json={"aiHelper": True})
    monkeypatch.setattr(helper, "ai_available", lambda: True)
    monkeypatch.setattr(
        helper,
        "ask_json",
        lambda *a, **k: {
            "summary": ["The goal is the analytics dashboard."],
            "actions": [],
            "tone": [{"p": 0, "label": "directive", "sure": True, "why": "A clear request."}],
        },
    )
    again = ruth.post(f"/api/meetings/{meeting['id']}/notes").json()
    assert again["madeBy"] == "ai" and again["options"]["tone"] is True
    assert again["paragraphs"][0]["tone"]["label"] == "directive"


def test_ai_down_falls_back_to_rules(ruth, monkeypatch):
    ruth.patch("/api/me", json={"aiHelper": True})
    monkeypatch.setattr(helper, "ai_available", lambda: True)

    def down(*args, **kwargs):
        raise helper.AssistantUnavailable()

    monkeypatch.setattr(helper, "ask_json", down)
    meeting = upload(ruth).json()
    meeting = ruth.get(f"/api/meetings/{meeting['id']}").json()
    assert meeting["status"] == "ready" and meeting["madeBy"] == "rules"


def test_edit_summary_actions_and_add_to_tasks(ruth):
    meeting = upload(ruth).json()
    mid = meeting["id"]
    edited = ruth.patch(
        f"/api/meetings/{mid}", json={"summary": ["  Goal:  analytics dashboard ", "", "Release Nov 16"]}
    )
    assert edited.json()["summary"] == ["Goal: analytics dashboard", "Release Nov 16"]

    added = ruth.post(f"/api/meetings/{mid}/actions", json={"text": "Share the release checklist", "owner": "Jordan"})
    item = added.json()["actions"][-1]
    assert item["owner"] == "Jordan" and item["status"] == "todo"
    changed = ruth.patch(f"/api/meetings/{mid}/actions/{item['id']}", json={"status": "doing", "due": "2026-11-02"})
    assert changed.json()["actions"][-1]["status"] == "doing"

    mine = [a for a in changed.json()["actions"] if a["owner"] == "you"]
    result = ruth.post(f"/api/meetings/{mid}/to-tasks", json={"ids": [a["id"] for a in mine]}).json()
    task_ids = [a["taskId"] for a in result["actions"] if a["taskId"]]
    assert len(task_ids) == len(mine)
    task = ruth.get(f"/api/tasks/{task_ids[0]}").json()
    assert task["source"] == "meeting" and task["meetingId"] == mid and task["listId"] == "work"
    assert task["when"] == "inbox"
    # Adding again does not make a second task.
    ruth.post(f"/api/meetings/{mid}/to-tasks", json={"ids": [a["id"] for a in mine]})
    assert len([t for t in ruth.get("/api/tasks", params={"view": "all"}).json() if t["source"] == "meeting"]) == len(
        mine
    )

    removed = ruth.delete(f"/api/meetings/{mid}/actions/{item['id']}").json()
    assert all(a["id"] != item["id"] for a in removed["actions"])


def test_name_speakers(ruth):
    meeting = upload(ruth).json()
    mid = meeting["id"]
    paras = ruth.get(f"/api/meetings/{mid}").json()["paragraphs"]
    first = ruth.put(f"/api/meetings/{mid}/paragraphs/{paras[0]['id']}/speaker", json={"speaker": "Sam"}).json()
    assert first["paragraphs"][0]["speaker"] == "Sam" and first["peopleCount"] == 1


def test_search_and_export(ruth):
    upload(ruth, title="Q4 planning")
    upload(ruth, title="Team standup", date="2026-10-20")
    titles = [m["title"] for m in ruth.get("/api/meetings").json()]
    assert titles == ["Q4 planning", "Team standup"]
    assert [m["title"] for m in ruth.get("/api/meetings", params={"q": "standup"}).json()] == ["Team standup"]
    assert len(ruth.get("/api/meetings", params={"q": "analytics dashboard"}).json()) == 2
    assert ruth.get("/api/meetings", params={"q": "nothing like this"}).json() == []

    mid = ruth.get("/api/meetings").json()[0]["id"]
    res = ruth.get(f"/api/meetings/{mid}/export")
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/markdown")
    assert res.text.startswith("# Q4 planning") and "## Action items" in res.text


def test_meetings_are_private(ruth, client):
    meeting = upload(ruth).json()
    client.headers.update({"Authorization": "Bearer priya"})
    assert client.get(f"/api/meetings/{meeting['id']}").status_code == 404
    assert client.get("/api/meetings").json() == []


def test_delete_meeting(ruth):
    meeting = upload(ruth, keepAudio="true").json()
    assert ruth.delete(f"/api/meetings/{meeting['id']}").status_code == 204
    assert ruth.get(f"/api/meetings/{meeting['id']}").status_code == 404


def test_deleting_while_working_stops_quietly(ruth, store, monkeypatch):
    def deleted_midway(path, on_progress=None, batched=True, on_start=None, **_):
        for doc in store.query("users/ruth/meetings"):
            store.delete(f"users/ruth/meetings/{doc['id']}")
        if on_progress:
            on_progress(50)
        return Transcript(SPOKEN, 40.0, "en")

    monkeypatch.setattr(engine, "transcribe", deleted_midway)
    upload(ruth)
    assert ruth.get("/api/meetings").json() == []
    assert ruth.get("/api/notices").json() == []


def test_pause_keeps_what_is_done_and_resume_carries_on(ruth, store, monkeypatch):
    monkeypatch.setattr(meetings, "PAUSE_CHECK_SECONDS", 0)
    carried_on_from = []

    def pausing(path, on_progress=None, batched=True, on_start=None, start_at=0.0, keep_going=None):
        on_start(40.0)
        if not start_at:
            # The student presses Pause partway through the first half.
            for doc in store.query("users/ruth/meetings"):
                store.update(f"users/ruth/meetings/{doc['id']}", {"pauseRequested": True})
            assert keep_going() is False
            return Transcript(SPOKEN[:2], 40.0, "en", stopped_at=14.0)
        carried_on_from.append(start_at)
        return Transcript(SPOKEN[2:], 40.0, "en")

    monkeypatch.setattr(engine, "transcribe", pausing)
    meeting = upload(ruth).json()
    paused = ruth.get(f"/api/meetings/{meeting['id']}").json()
    assert paused["status"] == "paused" and paused["resumeFrom"] == 14.0 and paused["progress"] == 35
    assert paused["pauseRequested"] is False and paused["paragraphs"] == []
    assert ruth.get("/api/meetings").json()[0]["status"] == "paused"

    done = ruth.post(f"/api/meetings/{meeting['id']}/resume").json()
    assert carried_on_from == [14.0]
    assert done["status"] == "ready" and done["resumeFrom"] is None
    text = " ".join(p["text"] for p in done["paragraphs"])
    assert "analytics dashboard" in text and "November 16" in text  # before and after the pause
    assert done["audioKept"] is False  # the recording is still removed once it is finished
    assert ruth.post(f"/api/meetings/{meeting['id']}/pause").json()["error"]["code"] == "not_pausable"
    assert ruth.post(f"/api/meetings/{meeting['id']}/resume").json()["error"]["code"] == "not_paused"


def test_pause_before_it_starts_and_changing_your_mind(ruth, monkeypatch):
    waiting = []
    monkeypatch.setattr(meetings, "submit", lambda kind, fn, *args: waiting.append((fn, args)))
    meeting = upload(ruth).json()
    url = f"/api/meetings/{meeting['id']}"
    assert ruth.post(f"{url}/pause").json()["pauseRequested"] is True
    assert ruth.post(f"{url}/resume").json()["pauseRequested"] is False  # changed their mind in time
    ruth.post(f"{url}/pause")
    fn, args = waiting.pop()
    fn(*args)
    assert ruth.get(url).json()["status"] == "paused"
    monkeypatch.setattr(meetings, "submit", lambda kind, fn, *args: fn(*args))
    assert ruth.post(f"{url}/resume").json()["status"] == "ready"


def test_description_is_saved_searched_edited_and_exported(ruth):
    first = upload(ruth, description="  Weekly check-in with Sam\nabout the   export feature ").json()
    upload(ruth, title="Team standup")
    assert first["description"] == "Weekly check-in with Sam\nabout the export feature"

    # Search finds words that are only in the description.
    found = ruth.get("/api/meetings", params={"q": "sam export"}).json()
    assert [m["id"] for m in found] == [first["id"]]
    assert found[0]["description"].startswith("Weekly check-in")

    changed = ruth.patch(f"/api/meetings/{first['id']}", json={"description": "Planning the Q4 release"}).json()
    assert changed["description"] == "Planning the Q4 release"
    assert ruth.get("/api/meetings", params={"q": "sam"}).json() == []
    assert len(ruth.get("/api/meetings", params={"q": "release planning"}).json()) == 1

    text = ruth.get(f"/api/meetings/{first['id']}/export").text
    assert text.startswith("# Q4 planning\n\nPlanning the Q4 release\n\nDate: 2026-10-21")

    # Emptying it removes it.
    cleared = ruth.patch(f"/api/meetings/{first['id']}", json={"description": "   "}).json()
    assert cleared["description"] is None
    assert ruth.patch(f"/api/meetings/{first['id']}", json={"description": "x" * 1001}).status_code == 422


def test_meeting_can_be_renamed(ruth):
    first = upload(ruth).json()
    renamed = ruth.patch(f"/api/meetings/{first['id']}", json={"title": "  Weekly   sync with Sam "}).json()
    assert renamed["title"] == "Weekly sync with Sam"
    assert ruth.get(f"/api/meetings/{first['id']}").json()["title"] == "Weekly sync with Sam"
    found = ruth.get("/api/meetings", params={"q": "weekly sync"}).json()
    assert [m["title"] for m in found] == ["Weekly sync with Sam"]
    assert ruth.get(f"/api/meetings/{first['id']}/export").text.startswith("# Weekly sync with Sam")

    blank = ruth.patch(f"/api/meetings/{first['id']}", json={"title": "   "})
    assert blank.status_code == 400 and blank.json()["error"]["code"] == "no_title"
    assert ruth.patch(f"/api/meetings/{first['id']}", json={"title": None}).status_code == 400
    assert ruth.patch(f"/api/meetings/{first['id']}", json={"title": "x" * 121}).status_code == 422
    assert ruth.get(f"/api/meetings/{first['id']}").json()["title"] == "Weekly sync with Sam"


def test_description_is_optional_and_goes_to_the_ai_helper(ruth, monkeypatch):
    seen = {}

    def fake_notes(paragraphs, student_name, today, want_tone, mode, about=None):
        seen["about"] = about
        return {"summary": ["ok"], "actions": [], "tone": {}, "madeBy": "rules"}

    monkeypatch.setattr(helper, "meeting_notes", fake_notes)
    plain = upload(ruth).json()
    assert plain["description"] is None and seen["about"] is None
    upload(ruth, description="Sprint review")
    assert seen["about"] == "Sprint review"
