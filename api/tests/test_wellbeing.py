def _answers(**kw):
    base = {"thinking": 1, "feelings": 1, "senses": 1, "everyday": 1, "people": 1, "tiredness": 1, "masking": 1}
    return {**base, **kw}


def test_checkin_saves_as_you_go_and_finishes(ruth, store, clock_at):
    clock_at("2026-10-22T09:10")
    first = ruth.put(
        "/api/wellbeing/checkin", json={"answers": {"thinking": 2}, "notes": {"thinking": "Slow morning"}}
    ).json()
    assert first["answers"] == {"thinking": 2} and first["finishedAt"] is None
    # Too few earlier check-ins for a usual level yet.
    assert first["usual"] == {}
    # Notes are stored sealed, never as plain text.
    assert store.get("users/ruth/checkins/2026-10-22")["notes"]["thinking"] != "Slow morning"
    assert ruth.get("/api/today").json()["checkin"]["done"] is False
    done = ruth.put(
        "/api/wellbeing/checkin", json={"answers": {"feelings": 1, "senses": None}, "finished": True}
    ).json()
    assert done["answers"] == {"thinking": 2, "feelings": 1, "senses": None} and done["finishedAt"]
    assert done["notes"] == {"thinking": "Slow morning"}
    assert ruth.get("/api/today").json()["checkin"]["done"] is True
    assert ruth.put("/api/wellbeing/checkin", json={"answers": {"thinking": 7}}).status_code == 422


def test_suggestions_follow_the_checkin(ruth, store, clock_at):
    for day in ["2026-10-18", "2026-10-19", "2026-10-20", "2026-10-21"]:
        store.set(f"users/ruth/checkins/{day}", {"day": day, "answers": _answers(), "createdAt": f"{day}T13:00:00Z"})
    clock_at("2026-10-22T09:10")
    ruth.put("/api/wellbeing/checkin", json={"answers": _answers(tiredness=3, people=3), "finished": True})
    page = ruth.get("/api/wellbeing").json()
    assert page["checkin"]["aboveUsual"] == ["people", "tiredness"]
    # The usual level of each area (the chart on Wellbeing marks it), from the days before.
    assert page["checkin"]["usual"] == {area: 1.0 for area in _answers()}
    s = page["suggestions"]
    assert s["show"] and s["reason"] == "Your check-in shows more tiredness than usual. These are optional."
    assert [i["key"] for i in s["items"]] == ["rest", "move", "time", "burnout"]
    email = s["items"][2]
    assert email["title"] == "Email supervisor" and email["link"] == "/write?mode=ask&goal=overwhelmed"
    ruth.put("/api/wellbeing/suggestions", json={"hidden": True})
    assert ruth.get("/api/wellbeing").json()["suggestions"] == {
        "show": False,
        "hidden": True,
        "reason": None,
        "items": [],
    }
    ruth.put("/api/wellbeing/suggestions", json={"hidden": False})
    assert ruth.get("/api/wellbeing").json()["suggestions"]["show"] is True


def test_masking_streak_and_note(ruth, store, clock_at):
    days = [f"2026-10-{d:02d}" for d in range(9, 22)]
    for i, day in enumerate(days):
        level = 3 if i >= 5 else 1
        store.set(
            f"users/ruth/checkins/{day}",
            {"day": day, "answers": _answers(masking=level), "createdAt": f"{day}T13:00:00Z"},
        )
    clock_at("2026-10-22T09:10")
    page = ruth.get("/api/wellbeing").json()
    assert [m["level"] for m in page["masking"]][-3:] == ["high", "high", None]
    assert page["maskingStreak"] == 8 and page["maskingNoteHidden"] is False
    ruth.put("/api/wellbeing/masking-note", json={"hidden": True})
    assert ruth.get("/api/wellbeing").json()["maskingNoteHidden"] is True


def test_moods_and_meeting_pattern(ruth, store, clock_at):
    for d in range(14, 22):
        day = f"2026-10-{d:02d}"
        busy = d % 2 == 0
        store.set(
            f"users/ruth/moods/m{d}", {"mood": "struggling" if busy else "good", "at": f"{day}T16:00:00Z", "day": day}
        )
        if busy:
            for h in (13, 14, 15):
                store.set(
                    f"users/ruth/events/e{d}{h}",
                    {
                        "provider": "google",
                        "title": "Meeting",
                        "start": f"{day}T{h + 4}:00:00Z",
                        "end": f"{day}T{h + 4}:30:00Z",
                    },
                )
    clock_at("2026-10-22T12:05")
    logged = ruth.post("/api/wellbeing/moods", json={"mood": "okay"}).json()
    assert logged["day"] == "2026-10-22"
    page = ruth.get("/api/wellbeing").json()
    assert page["moods"][-1]["mood"] == "okay"
    assert page["moodPattern"] == {"kind": "meetings", "lower": 4, "of": 4}
    assert ruth.delete(f"/api/wellbeing/moods/{logged['id']}").status_code == 204
    assert ruth.post("/api/wellbeing/moods", json={"mood": "fine"}).status_code == 422


def test_one_mood_per_day(ruth, store, clock_at):
    # An older version could keep two on one day: only the latest one counts.
    store.set("users/ruth/moods/a", {"mood": "good", "at": "2026-10-21T13:00:00Z", "day": "2026-10-21"})
    store.set("users/ruth/moods/b", {"mood": "okay", "at": "2026-10-21T18:00:00Z", "day": "2026-10-21"})
    clock_at("2026-10-22T09:00")
    first = ruth.post("/api/wellbeing/moods", json={"mood": "good"}).json()
    assert first["changed"] is False
    clock_at("2026-10-22T15:30")
    again = ruth.post("/api/wellbeing/moods", json={"mood": "struggling"}).json()
    assert again["id"] == first["id"] and again["changed"] is True and again["was"] == "good"
    moods = ruth.get("/api/wellbeing").json()["moods"]
    assert [(m["day"], m["mood"]) for m in moods] == [("2026-10-21", "okay"), ("2026-10-22", "struggling")]
    assert len([d for d in store.query("users/ruth/moods") if d["day"] == "2026-10-22"]) == 1
    # The next day starts a new entry.
    clock_at("2026-10-23T08:00")
    assert ruth.post("/api/wellbeing/moods", json={"mood": "great"}).json()["changed"] is False
    assert len(ruth.get("/api/wellbeing").json()["moods"]) == 3


def test_conditions_and_lists(ruth, clock_at):
    clock_at("2026-10-21T10:00")
    ruth.put("/api/wellbeing/conditions", json={"drained": ["Open-plan noise"], "helped": ["Quiet room"]})
    clock_at("2026-10-22T10:00")
    out = ruth.post("/api/wellbeing/conditions/options", json={"name": " Strong  smells ", "kind": "drained"}).json()
    assert "Strong smells" in out["drainedOptions"] and out["today"]["drained"] == ["Strong smells"]
    out = ruth.put(
        "/api/wellbeing/conditions", json={"drained": ["Open-plan noise", "Strong smells"], "helped": []}
    ).json()
    assert out["monthDrained"] == ["Open-plan noise", 2] and out["monthHelped"] == ["Quiet room", 1]
    lists = ruth.put(
        "/api/wellbeing/lists",
        json={"helps": ["A 10-minute walk", " ", "A 10-minute walk"], "stresses": ["Loud, sudden noises"]},
    ).json()
    assert lists == {"helps": ["A 10-minute walk"], "stresses": ["Loud, sudden noises"]}
    page = ruth.get("/api/wellbeing").json()
    assert page["helps"] == ["A 10-minute walk"] and page["keepDays"] == 90
    assert ruth.delete("/api/wellbeing").status_code == 204
    assert ruth.get("/api/wellbeing").json()["helps"] == []


def test_quiet_rest_from_wellbeing(ruth, clock_at):
    clock_at("2026-10-22T10:00")
    state = ruth.post("/api/focus/break/rest", json={"minutes": 10}).json()
    assert state["rest"]["minutes"] == 10 and state["rest"]["finishedTitle"] == ""


def test_a_missed_day_can_be_filled_in(ruth, clock_at):
    clock_at("2026-10-22T09:00")
    for back, mood in ((1, "good"), (3, "struggling"), (6, "okay"), (29, "great")):
        day = f"2026-10-{22 - back:02d}" if back < 22 else f"2026-09-{30 - (back - 22):02d}"
        entry = ruth.post("/api/wellbeing/moods", json={"mood": mood, "day": day}).json()
        assert (entry["day"], entry["mood"], entry["changed"]) == (day, mood, False)
    # Kept as noon that day, so the log stays in day order.
    assert ruth.get("/api/wellbeing").json()["moods"][1]["at"].startswith("2026-10-16T")
    again = ruth.post("/api/wellbeing/moods", json={"mood": "great", "day": "2026-10-21"}).json()
    assert (again["changed"], again["was"]) == (True, "good")
    today_entry = ruth.post("/api/wellbeing/moods", json={"mood": "okay"}).json()
    assert today_entry["day"] == "2026-10-22"
    days = [(m["day"], m["mood"]) for m in ruth.get("/api/wellbeing").json()["moods"]]
    assert days == [
        ("2026-09-23", "great"),
        ("2026-10-16", "okay"),
        ("2026-10-19", "struggling"),
        ("2026-10-21", "great"),
        ("2026-10-22", "okay"),
    ]
    for day, code in (("2026-10-23", "future_day"), ("2026-09-22", "too_old")):
        reply = ruth.post("/api/wellbeing/moods", json={"mood": "good", "day": day})
        assert reply.status_code == 400
        assert reply.json()["error"]["code"] == code
