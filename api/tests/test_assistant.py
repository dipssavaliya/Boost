import pytest

from boost.assistant import service as helper
from boost.speech import engine
from boost.speech.engine import Segment, Transcript


@pytest.fixture
def ai_on(ruth, monkeypatch):
    ruth.patch("/api/me", json={"aiHelper": True})
    monkeypatch.setattr(helper, "ai_available", lambda: True)
    return ruth


def test_status_without_ai(ruth):
    status = ruth.get("/api/assist/status").json()
    assert status == {"aiAvailable": False, "aiOn": False, "speech": False}


def test_breakdown_with_built_in_rules(ruth):
    res = ruth.post(
        "/api/assist/breakdown", json={"title": "Reply to client email", "existing": ["Read the message carefully"]}
    )
    data = res.json()
    assert data["madeBy"] == "rules"
    titles = [s["title"] for s in data["steps"]]
    assert "Draft a short reply" in titles and "Read the message carefully" not in titles


def test_breakdown_with_ai(ai_on, monkeypatch):
    monkeypatch.setattr(
        helper,
        "ask_json",
        lambda *a, **k: {
            "steps": [
                {"title": "Open the email", "minutes": 5, "difficulty": "easy"},
                {"title": "", "minutes": 5},
                {"title": "Write reply", "minutes": 900},
            ],
            "note": "Start with the easy part.",
        },
    )
    data = ai_on.post("/api/assist/breakdown", json={"title": "Reply to client email"}).json()
    assert data["madeBy"] == "ai"
    assert [s["title"] for s in data["steps"]] == ["Open the email", "Write reply"]
    assert data["steps"][1]["minutes"] is None  # 900 minutes is not a real step


def test_brain_dump_with_rules_and_duplicates(ruth):
    ruth.post("/api/tasks", json={"title": "Reply to client email"})
    text = (
        "need to answer the client about the new date. also ask priya about staging access. "
        "expense form by friday. dentist sometime. reply to client email"
    )
    data = ruth.post("/api/assist/brain-dump", json={"text": text}).json()
    titles = [t["title"] for t in data["tasks"]]
    assert "Ask priya about staging access" in titles
    expense = next(t for t in data["tasks"] if t["title"].lower().startswith("expense form"))
    assert expense["deadline"] and expense["deadline"].endswith("T17:00") and expense["day"] is None
    dentist = next(t for t in data["tasks"] if t["title"].lower().startswith("dentist"))
    assert dentist["anytime"] is True and dentist["list"] == "health"
    reply = next(t for t in data["tasks"] if t["title"].lower() == "reply to client email")
    assert reply["duplicateOf"]["title"] == "Reply to client email"


def test_brain_dump_chat_needs_ai(ruth):
    res = ruth.post("/api/assist/brain-dump/revise", json={"tasks": [{"title": "Demo"}], "instruction": "Split it"})
    assert res.status_code == 409 and res.json()["error"]["code"] == "helper_off"


def test_brain_dump_chat_with_ai(ai_on, monkeypatch):
    monkeypatch.setattr(
        helper,
        "ask_json",
        lambda *a, **k: {
            "tasks": [
                {"title": "Test the demo environment", "list": "work", "minutes": 30},
                {"title": "Write demo talking points", "list": "nope", "minutes": 60},
            ],
            "reply": "Done. I split the demo into two tasks.",
        },
    )
    data = ai_on.post(
        "/api/assist/brain-dump/revise",
        json={"tasks": [{"title": "Prepare demo"}], "instruction": "Split the demo into two"},
    ).json()
    assert data["reply"].startswith("Done")
    assert [t["list"] for t in data["tasks"]] == ["work", None]


def test_save_brain_dump(ruth, clock_at):
    clock_at("2026-10-22T10:02")
    tasks = [
        {"title": "Ask Priya about staging access", "list": "work", "minutes": 5},
        {"title": "Submit expense form", "list": "work", "deadline": "2026-10-23T17:00"},
        {"title": "Book dentist appointment", "list": "personal", "anytime": True},
        {"title": "Call the bank", "day": "2026-10-26"},
    ]
    created = ruth.post("/api/assist/brain-dump/save", json={"tasks": tasks}).json()
    by_title = {t["title"]: t for t in created}
    assert by_title["Ask Priya about staging access"]["when"] == "inbox"
    assert by_title["Submit expense form"]["deadline"] == "2026-10-23T21:00:00Z"  # 5 pm in Toronto
    assert by_title["Book dentist appointment"]["when"] == "anytime"
    assert by_title["Call the bank"]["when"] == "allDay" and by_title["Call the bank"]["day"] == "2026-10-26"
    assert all(t["source"] == "brainDump" for t in created)


def test_saved_appointment_sits_at_its_time_in_the_calendar(ruth):
    tasks = [
        {"title": "Attend appointment", "list": "health", "minutes": 60, "day": "2030-03-09", "time": "15:00"},
        {"title": "Water the plants", "day": "2030-03-09"},
    ]
    created = {t["title"]: t for t in ruth.post("/api/assist/brain-dump/save", json={"tasks": tasks}).json()}
    assert created["Attend appointment"]["when"] == "timed" and created["Attend appointment"]["startMinute"] == 900
    assert created["Water the plants"]["when"] == "allDay" and created["Water the plants"]["startMinute"] is None
    day = ruth.get("/api/calendar?start=2030-03-09&days=1").json()["days"][0]
    blocks = [b for b in day["blocks"] if b.get("task")]
    assert [(b["task"]["title"], b["start"], b["end"]) for b in blocks] == [("Attend appointment", 900, 960)]
    assert [t["title"] for t in day["allDay"]] == ["Water the plants"]


def test_a_time_that_has_passed_is_refused(ruth):
    from datetime import date, timedelta

    today = date.fromisoformat(ruth.get("/api/tasks/summary").json()["today"])
    yesterday = (today - timedelta(days=1)).isoformat()
    late = {"title": "Lunch", "day": yesterday, "time": "12:00"}
    res = ruth.post("/api/assist/brain-dump/save", json={"tasks": [late]})
    assert res.status_code == 400 and res.json()["error"]["code"] == "past_time"
    assert ruth.get("/api/tasks?view=all").json() == []
    # Without a time, an earlier day is fine: the task simply moves on to today.
    ok = ruth.post("/api/assist/brain-dump/save", json={"tasks": [{"title": "Lunch", "day": yesterday}]})
    assert ok.status_code == 201


def test_bad_time_is_refused(ruth):
    task = {"title": "Lunch", "day": "2030-03-09", "time": "25:00"}
    res = ruth.post("/api/assist/brain-dump/save", json={"tasks": [task]})
    assert res.status_code == 422


@pytest.mark.parametrize(
    ("words", "day", "time"),
    [
        ("dentist appointment on saturday at 3pm", "2026-10-24", "15:00"),
        ("call mom tomorrow at 10:30 am", "2026-10-23", "10:30"),
        ("standup today at 15:00", "2026-10-22", "15:00"),
        ("read pages 3 to 5", None, None),
    ],
)
def test_set_times_without_the_helper(words, day, time):
    from datetime import date

    from boost.assistant import rules

    task = rules.brain_dump(words, date(2026, 10, 22))[0]
    assert (task["day"], task["time"]) == (day, time)
    assert "3pm" not in task["title"] and "10:30" not in task["title"]


def test_voice_note(ruth, monkeypatch):
    monkeypatch.setattr(
        engine,
        "transcribe",
        lambda path, batched=True, **k: Transcript(
            [Segment(0, 2, "Email Sam."), Segment(2, 4, "Buy milk.")], 4.0, "en"
        ),
    )
    res = ruth.post("/api/assist/transcribe", files={"file": ("voice.webm", b"abc", "audio/webm")})
    assert res.json() == {"text": "Email Sam. Buy milk.", "seconds": 4.0}


def test_write_needs_ai(ruth):
    res = ruth.post("/api/assist/write", json={"mode": "draft", "goal": "Ask for 3 more days"})
    assert res.status_code == 409


def test_write_checks_input(ai_on):
    res = ai_on.post("/api/assist/write", json={"mode": "rewrite"})
    assert res.status_code == 400 and "paste your text" in res.json()["error"]["message"]


def test_write_with_ai(ai_on, monkeypatch):
    seen = {}

    def fake(system, prompt, temperature=0.3, timeout=60.0):
        seen["prompt"] = prompt
        return {
            "reply": "Asking early is normal.",
            "subject": "Export feature: new date",
            "draft": "Hi Sam,\n\nCould I have until Wednesday?\n\nThanks,\nRuth",
            "whatBoostDid": ["Put the request first", ""],
            "howItMayRead": "Clear and polite.",
        }

    monkeypatch.setattr(helper, "ask_json", fake)
    body = {
        "mode": "ask",
        "channel": "email",
        "audience": "My manager (Sam)",
        "goal": "Get 3 more days",
        "tone": "direct",
        "length": "short",
        "tweak": "shorter",
        "previous": "Hi Sam, ...",
    }
    data = ai_on.post("/api/assist/write", json=body).json()
    assert data["subject"] == "Export feature: new date"
    assert data["whatBoostDid"] == ["Put the request first"]
    assert "Make it shorter" in seen["prompt"] and "Ruth" in seen["prompt"]


def test_write_chat_message_has_no_subject(ai_on, monkeypatch):
    monkeypatch.setattr(helper, "ask_json", lambda *a, **k: {"subject": "Hi", "draft": "Hey, quick question."})
    data = ai_on.post("/api/assist/write", json={"mode": "draft", "channel": "chat", "goal": "Ask a question"}).json()
    assert data["subject"] is None and data["draft"] == "Hey, quick question."


def test_write_each_mode(ai_on, monkeypatch):
    prompts = []
    answers = {
        "draft": {
            "points": ["The export is about 80% done", "Testing starts on Monday"],
            "subject": "Weekly update",
            "draft": "Hi team,\n\nQuick update.",
            "whatBoostDid": ["Main news first"],
        },
        "rewrite": {
            "draft": "Hi Sam,\n\nI can't make the 3:00 pm meeting.",
            "changes": ["Added a greeting"],
            "words": [{"was": "hey sam", "now": "Hi Sam,"}, {"was": "", "now": "Thanks, Ruth"}, {"was": "x"}],
        },
        "reply": {
            "asking": {
                "request": "Take over the demo prep",
                "when": "today, by end of day",
                "by": "17:00",
                "kind": "request",
                "sure": "fairly sure",
                "note": "A question with a deadline.",
            },
            "draft": "Hi Sam,\n\nYes, I can.",
            "whatBoostDid": ["Answered first"],
        },
        "ask": {
            "subject": "New date",
            "draft": "Hi Sam,",
            "howItMayRead": "Clear.",
            "sure": "maybe",
            "inPerson": ["Start with: can I ask for a new date?"],
        },
        "prepare": {
            "opening": "I'd like to talk about how I work best.",
            "points": ["Less noise helps"],
            "questions": [{"q": "Which days?", "a": "Tuesday and Thursday."}, {"q": ""}],
            "pause": "Can I think about that?",
            "firstLine": "Sure, what's on your mind?",
        },
    }

    def fake(system, prompt, temperature=0.3, timeout=60.0):
        prompts.append(prompt)
        kind = next(
            k
            for k, v in {
                "draft": "write a new message",
                "rewrite": "rewrite the student",
                "reply": "write a reply",
                "ask": "asks for something",
                "prepare": "get ready to say",
            }.items()
            if v in prompt
        )
        return answers[kind]

    monkeypatch.setattr(helper, "ask_json", fake)
    post = lambda body: ai_on.post("/api/assist/write", json=body)  # noqa: E731

    d = post(
        {
            "mode": "draft",
            "goal": "Weekly update",
            "tone": "friendly",
            "points": ["  The export is 80% done ", "", "Testing Monday"],
        }
    ).json()
    assert d["points"][0] == "The export is about 80% done" and d["subject"] == "Weekly update"
    assert "- The export is 80% done\n- Testing Monday" in prompts[-1] and "friendly and relaxed" in prompts[-1]

    r = post(
        {
            "mode": "rewrite",
            "text": "hey sam i cant make the 3pm",
            "sounds": ["formal", "clearer"],
            "toneWords": "less worried",
            "keepWords": False,
            "tweak": "even-shorter",
        }
    ).json()
    assert r["changes"] == ["Added a greeting"] and r["words"] == [
        {"was": "hey sam", "now": "Hi Sam,"},
        {"was": "(nothing)", "now": "Thanks, Ruth"},
    ]
    assert (
        "more formal, clearer, less worried" in prompts[-1]
        and "change the wording freely" in prompts[-1]
        and "even shorter" in prompts[-1]
    )

    p = post(
        {"mode": "reply", "text": "Could you take over the demo prep?", "answer": "yes-but", "answerWords": None}
    ).json()
    assert p["asking"]["by"] == "17:00" and p["asking"]["kind"] == "request" and p["subject"] is None
    assert "Yes, with a condition" in prompts[-1]

    a = post(
        {"mode": "ask", "goal": "Get 3 more days", "toneWords": "calm, not worried", "lengthWords": "two lines"}
    ).json()
    assert a["sure"] == "fairly sure" and a["inPerson"] and a["howItMayRead"] == "Clear."
    assert "Tone: calm, not worried." in prompts[-1] and "Length: two lines." in prompts[-1]

    plan = post(
        {
            "mode": "prepare",
            "goal": "Work from home two days a week",
            "when": "Thursday at 2:00 pm",
            "worries": ["hard-questions", "My voice shaking"],
        }
    ).json()
    assert plan["questions"] == [{"q": "Which days?", "a": "Tuesday and Thursday."}]
    assert plan["pause"] == ["Can I think about that?"] and plan["firstLine"] == "Sure, what's on your mind?"
    assert "hard questions, My voice shaking" in prompts[-1] and "Tone:" not in prompts[-1]

    assert post({"mode": "prepare"}).status_code == 400


def test_saved_draft_per_mode(ai_on, store):
    assert ai_on.get("/api/assist/drafts/reply").json() is None
    saved = ai_on.put("/api/assist/drafts/reply", json={"text": "Hi Sam,\n\nYes, I can.", "audience": "Sam"}).json()
    assert saved["mode"] == "reply" and saved["text"].startswith("Hi Sam")
    assert store.get("users/ruth/drafts/reply")["text"] != saved["text"]  # kept sealed
    assert ai_on.get("/api/assist/drafts/reply").json()["audience"] == "Sam"
    assert ai_on.delete("/api/assist/drafts/reply").status_code == 204
    assert ai_on.get("/api/assist/drafts/reply").json() is None
    assert ai_on.put("/api/assist/drafts/other", json={"text": "x"}).status_code == 422


def test_read_message_screenshot(ai_on, monkeypatch):
    seen = {}

    def fake(system, prompt, temperature=0.3, timeout=60.0, images=None):
        seen["prompt"] = prompt
        return {
            "lines": ["Hi Ruth, could you take over", "the demo prep?", "Thanks, Sam"],
            "app": "Teams",
            "from": "Sam",
        }

    monkeypatch.setattr(helper, "ask_json", fake)
    res = ai_on.post("/api/assist/read-photo?kind=message", files={"file": ("shot.png", b"png", "image/png")}).json()
    assert res == {
        "text": "Hi Ruth, could you take over\nthe demo prep?\nThanks, Sam",
        "lines": 3,
        "app": "Teams",
        "from": "Sam",
    }
    assert "screenshot of a message" in seen["prompt"]
