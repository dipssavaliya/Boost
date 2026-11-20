def test_event_touches_survive_sync(ruth, store, clock_at):
    clock_at("2026-10-22T08:00")
    store.set(
        "users/ruth/events/outlook-1",
        {
            "provider": "outlook",
            "title": "Team standup",
            "start": "2026-10-22T15:00:00Z",
            "end": "2026-10-22T15:15:00Z",
        },
    )
    out = ruth.patch(
        "/api/events/outlook-1",
        json={
            "colour": "grey",
            "icon": "people",
            "tags": ["#Team"],
            "steps": [{"title": "Write 2 updates", "done": True}, {"title": "Note one blocker"}],
        },
    ).json()
    assert out["tags"] == ["team"] and [s["done"] for s in out["steps"]] == [True, False]
    cal = ruth.get("/api/calendar?start=2026-10-22&days=1").json()
    event = next(b["event"] for b in cal["days"][0]["blocks"] if b["kind"] == "event")
    assert event["icon"] == "people" and event["colour"] == "grey" and event["steps"][0]["title"] == "Write 2 updates"
    assert ruth.patch("/api/events/nope", json={"icon": "star"}).status_code == 404


def test_reshuffle_banner(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    a = ruth.post("/api/tasks", json={"title": "Reply to client email", "day": "2026-10-22", "minutes": 45}).json()
    b = ruth.post("/api/tasks", json={"title": "Read module 3", "day": "2026-10-22", "minutes": 30}).json()
    ruth.put("/api/plans/2026-10-22", json={"taskIds": [a["id"], b["id"]], "start": 540, "finish": 1020})
    assert ruth.get("/api/reshuffles/latest").json() is None
    change = ruth.post(f"/api/plans/2026-10-22/tasks/{a['id']}/extend", json={"minutes": 15}).json()
    note = ruth.get("/api/reshuffles/latest").json()
    assert note["id"] == change["reshuffle"]["id"]
    assert (note["kind"], note["title"], note["minutes"], note["was"], note["moved"]) == (
        "extend",
        "Reply to client email",
        15,
        45,
        1,
    )
    assert ruth.post(f"/api/reshuffles/{note['id']}/dismiss").status_code == 204
    assert ruth.get("/api/reshuffles/latest").json() is None


def test_read_photo_needs_helper_then_reads(ruth, monkeypatch):
    from boost.assistant import service as helper

    photo = ("notes.jpg", b"\xff\xd8fake", "image/jpeg")
    res = ruth.post("/api/assist/read-photo", files={"file": photo})
    assert res.status_code == 409
    ruth.patch("/api/me", json={"aiHelper": True})
    monkeypatch.setattr(helper, "ai_available", lambda: True)
    seen = {}

    def fake(system, prompt, temperature=0.3, timeout=60.0, images=None):
        seen["images"] = images
        return {"lines": ["answer client re: new date", " ask Priya: staging access "]}

    monkeypatch.setattr(helper, "ask_json", fake)
    out = ruth.post("/api/assist/read-photo", files={"file": photo}).json()
    assert out == {"text": "answer client re: new date\nask Priya: staging access", "lines": 2}
    assert seen["images"] == [("image/jpeg", b"\xff\xd8fake")]
    assert ruth.post("/api/assist/read-photo", files={"file": ("a.txt", b"hi", "text/plain")}).status_code == 400


def test_place_finds_first_free_time(ruth, store, clock_at):
    clock_at("2026-10-22T13:50")  # Thursday
    store.set(
        "users/ruth/events/outlook-2",
        {"provider": "outlook", "title": "Client call", "start": "2026-10-22T18:00:00Z", "end": "2026-10-22T19:00:00Z"},
    )  # 2-3 pm
    ruth.post("/api/tasks", json={"title": "Write report", "day": "2026-10-22", "startMinute": 15 * 60, "minutes": 90})
    small = ruth.post("/api/tasks", json={"title": "Ask IT for a monitor", "minutes": 10}).json()
    placed = ruth.post(f"/api/calendar/place/{small['id']}").json()
    # After the call and the report, with a 5-minute gap: 4:35 today.
    assert (placed["day"], placed["startMinute"], placed["when"]) == ("2026-10-22", 16 * 60 + 35, "timed")
    big = ruth.post("/api/tasks", json={"title": "Update API docs", "minutes": 60}).json()
    placed = ruth.post(f"/api/calendar/place/{big['id']}").json()
    # An hour doesn't fit before 5:00 today, so it goes to 9:00 tomorrow.
    assert (placed["day"], placed["startMinute"]) == ("2026-10-23", 9 * 60)
