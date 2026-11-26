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


def test_drafts_are_asked_to_sound_like_a_person(ai_on, monkeypatch):
    seen = {}

    def fake(system, prompt, temperature=0.3, timeout=60.0):
        seen.update(system=system, prompt=prompt)
        return {"subject": "Two changes at my desk", "draft": "Hi Sam,\n\nWould it be possible...", "reply": "Done."}

    monkeypatch.setattr(helper, "ask_json", fake)
    body = {"mode": "ask", "audience": "My manager (Sam)", "goal": "Dimmer lights and fewer tasks", "tone": "warm"}
    assert ai_on.post("/api/assist/write", json=body).status_code == 200
    # Its own voice: natural and human, without the stock phrases that make a message sound generated.
    assert "never like a template or a chatbot" in seen["system"] and "contractions" in seen["system"]
    assert "Thank you for reading this" in seen["system"] and "I want to ask for" in seen["system"]
    # Warm means warm, and missing details are written around instead of left as [Manager's Name].
    assert "Would it be possible" in seen["prompt"] and "a kind opening line" in seen["prompt"]
    assert "never for a name, a team or the company" in seen["prompt"]


def test_words_from_photos_and_pdfs_are_background(ai_on, monkeypatch):
    seen = {}
    monkeypatch.setattr(helper, "ask_json", lambda system, prompt, **k: seen.update(prompt=prompt) or {"draft": "Hi,"})
    body = {"mode": "draft", "goal": "Reply about the new policy", "context": "Policy 4.2: desks are booked weekly."}
    assert ai_on.post("/api/assist/write", json=body).status_code == 200
    assert (
        "Background from photos and PDFs" in seen["prompt"] and "Policy 4.2: desks are booked weekly." in seen["prompt"]
    )
    assert ai_on.post("/api/assist/write", json={**body, "context": "x" * 8001}).status_code == 422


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


# ---------- Several photos and PDFs of notes (brain dump) ----------
def make_pdf(pages: list[str | None], password: str | None = None) -> bytes:
    """A small PDF: a typed page for each text, and a blank page, like a scan, for each None."""
    from io import BytesIO

    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    font = writer._add_object(
        DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
    )
    for text in pages:
        page = writer.add_blank_page(width=612, height=792)
        if text:
            stream = DecodedStreamObject()
            lines = " ".join(f"({line}) Tj T*" for line in text.split("\n"))
            stream.set_data(f"BT /F1 12 Tf 72 720 Td 14 TL {lines} ET".encode())
            page[NameObject("/Contents")] = writer._add_object(stream)
            page[NameObject("/Resources")] = DictionaryObject(
                {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
            )
    if password:
        writer.encrypt(password)
    out = BytesIO()
    writer.write(out)
    return out.getvalue()


TYPED = make_pdf(["Email Sam about the demo\nBook the room for Friday", "Expense form by Monday"])
SCAN = make_pdf([None, None])


def send(client, *files):
    return client.post("/api/assist/read-pages", files=[("files", f) for f in files])


def test_typed_pdf_is_read_without_the_ai_helper(ruth):
    res = send(ruth, ("plan.pdf", TYPED, "application/pdf"))
    assert res.status_code == 200
    [page] = res.json()
    assert page["readBy"] == "pdf" and page["pages"] == 2 and page["problem"] is None
    assert page["text"].split("\n") == [
        "Email Sam about the demo",
        "Book the room for Friday",
        "Expense form by Monday",
    ]
    assert page["lines"] == 3


def test_photos_and_scans_need_the_ai_helper_but_the_rest_still_reads(ruth):
    mixed = make_pdf(["Call the bank about the card", None])
    pages = send(
        ruth,
        ("page1.jpg", b"jpeg", "image/jpeg"),
        ("scan.pdf", SCAN, "application/pdf"),
        ("plan.pdf", TYPED, "application/pdf"),
        ("mixed.pdf", mixed, "application/pdf"),
    ).json()
    assert [p["name"] for p in pages] == ["page1.jpg", "scan.pdf", "plan.pdf", "mixed.pdf"]
    assert pages[0]["code"] == "helper_off" and pages[0]["text"] == ""
    assert pages[1]["code"] == "helper_off" and pages[1]["pages"] == 2
    assert pages[2]["code"] is None and pages[2]["lines"] == 3
    # Part typed, part scanned: the typed part is kept, and the student hears why the rest is missing.
    assert pages[3]["code"] == "partly" and pages[3]["text"] == "Call the bank about the card"


def test_photos_and_scans_go_to_the_ai_helper_in_one_request(ai_on, monkeypatch):
    calls = []

    def fake(system, prompt, temperature=0.3, timeout=60.0, images=None):
        calls.append((prompt, [mime for mime, _ in images]))
        return {
            "files": [
                {"lines": ["Ask Priya about staging access", "  dentist   sometime "]},
                {"lines": []},
                {"lines": ["Finish the onboarding quiz"]},
            ]
        }

    monkeypatch.setattr(helper, "ask_json", fake)
    pages = send(
        ai_on,
        ("page1.jpg", b"jpeg-1", "image/jpeg"),
        ("plan.pdf", TYPED, "application/pdf"),
        ("page2.png", b"png-2", "image/png"),
        ("scan.pdf", SCAN, "application/pdf"),
    ).json()
    assert len(calls) == 1
    prompt, mimes = calls[0]
    assert mimes == ["image/jpeg", "image/png", "application/pdf"]  # the typed PDF isn't sent at all
    assert "file 3: a PDF with 2 pages" in prompt
    assert [(p["name"], p["readBy"]) for p in pages] == [
        ("page1.jpg", "ai"),
        ("plan.pdf", "pdf"),
        ("page2.png", "ai"),
        ("scan.pdf", "ai"),
    ]
    assert pages[0]["text"] == "Ask Priya about staging access\ndentist sometime"
    assert pages[2]["text"] == "" and pages[2]["lines"] == 0
    assert pages[3]["text"] == "Finish the onboarding quiz"


def test_an_answer_that_does_not_line_up_is_read_one_file_at_a_time(ai_on, monkeypatch):
    calls = []

    def fake(system, prompt, temperature=0.3, timeout=60.0, images=None):
        calls.append(len(images))
        if len(images) > 1:
            return {"files": [{"lines": ["only one"]}]}
        return {"lines": [f"from {images[0][1].decode()}"]}

    monkeypatch.setattr(helper, "ask_json", fake)
    pages = send(ai_on, ("a.jpg", b"first", "image/jpeg"), ("b.jpg", b"second", "image/jpeg")).json()
    assert calls == [2, 1, 1]
    assert [p["text"] for p in pages] == ["from first", "from second"]


def test_a_big_set_is_split_into_requests_that_fit(ai_on, monkeypatch):
    sizes = []
    monkeypatch.setattr(helper, "SEND_BYTES", 10)
    monkeypatch.setattr(
        helper,
        "ask_json",
        lambda *a, images=None, **k: sizes.append(len(images)) or {"files": [{"lines": ["x"]}] * len(images)},
    )
    pages = send(
        ai_on, ("a.jpg", b"123456", "image/jpeg"), ("b.jpg", b"123", "image/jpeg"), ("c.jpg", b"1234567", "image/jpeg")
    ).json()
    assert sizes == [2, 1]
    assert all(p["text"] == "x" for p in pages)


def test_when_the_ai_helper_is_down_each_file_says_so(ai_on, monkeypatch):
    def down(*a, **k):
        raise helper.AssistantUnavailable("The AI helper is busy (free daily limit reached). Please try again later.")

    monkeypatch.setattr(helper, "ask_json", down)
    pages = send(ai_on, ("a.jpg", b"jpeg", "image/jpeg"), ("plan.pdf", TYPED, "application/pdf")).json()
    assert pages[0]["code"] == "assistant_unavailable" and "busy" in pages[0]["problem"]
    assert pages[1]["code"] is None and pages[1]["lines"] == 3


def test_files_boost_cannot_use_are_explained_one_by_one(ruth):
    assert send(ruth, *[(f"{n}.pdf", TYPED, "application/pdf") for n in range(6)]).status_code == 400
    long_pdf = make_pdf([f"Page {n} of the meeting notes" for n in range(11)])
    pages = send(
        ruth,
        ("notes.txt", b"hello", "text/plain"),
        ("huge.jpg", b"x" * (10 * 1024 * 1024 + 1), "image/jpeg"),
        ("long.pdf", long_pdf, "application/pdf"),
        ("locked.pdf", make_pdf(["Secret plan for the launch"], password="pw"), "application/pdf"),
        ("broken.pdf", b"%PDF-1.4 not really", "application/pdf"),
    ).json()
    assert [p["code"] for p in pages] == ["bad_type", "too_big", "too_long", "locked", "unreadable"]
    assert pages[2]["pages"] == 11
    assert all(p["problem"] and p["text"] == "" for p in pages)
    # A PDF sent without its type is still known by its name, and an empty photo is turned away.
    pages = send(ruth, ("plan.PDF", TYPED, "application/octet-stream"), ("empty.png", b"", "image/png")).json()
    assert pages[0]["readBy"] == "pdf" and pages[1]["code"] == "unreadable"
