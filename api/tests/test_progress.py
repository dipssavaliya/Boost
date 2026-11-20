from zoneinfo import ZoneInfo

TZ = ZoneInfo("America/Toronto")


def _mentor(client, ruth):
    as_priya = {"Authorization": "Bearer priya"}
    client.get("/api/me", headers=as_priya)
    code = ruth.post("/api/mentor-links/code").json()["code"]
    link = client.post("/api/mentor-links/join", headers=as_priya, json={"code": code.lower()}).json()
    assert link["status"] == "active" and client.get("/api/me", headers=as_priya).json()["role"] == "mentor"
    return as_priya


def test_code_works_once(ruth, client):
    as_priya = {"Authorization": "Bearer priya"}
    client.get("/api/me", headers=as_priya)
    code = ruth.post("/api/mentor-links/code").json()["code"]
    assert len(code) == 6
    assert ruth.post("/api/mentor-links/join", json={"code": code}).status_code == 400  # not your own
    assert client.post("/api/mentor-links/join", headers=as_priya, json={"code": code}).status_code == 201
    assert client.post("/api/mentor-links/join", headers=as_priya, json={"code": code}).status_code == 400
    assert ruth.get("/api/me").json()["mentor"]["name"] == "Priya"


def test_evening_review(ruth, store, clock_at):
    clock_at("2026-10-22T08:00")
    a = ruth.post(
        "/api/tasks", json={"title": "Review analytics pull request", "day": "2026-10-22", "minutes": 40}
    ).json()
    b = ruth.post(
        "/api/tasks",
        json={
            "title": "Prepare demo talking points",
            "day": "2026-10-22",
            "steps": [{"title": "a"}, {"title": "b"}, {"title": "c"}],
        },
    ).json()
    ruth.post("/api/tasks", json={"title": "Read onboarding module 3", "day": "2026-10-22"})
    ruth.post("/api/tasks", json={"title": "Weekly review", "day": "2026-10-23", "minutes": 30})
    late = ruth.post(
        "/api/tasks", json={"title": "Call the bank", "day": "2026-10-22", "startMinute": 17 * 60, "minutes": 15}
    ).json()
    store.set(
        "users/ruth/events/outlook-x",
        {"provider": "outlook", "title": "Client demo", "start": "2026-10-23T18:00:00Z", "end": "2026-10-23T19:00:00Z"},
    )
    clock_at("2026-10-22T16:30")
    ruth.patch(f"/api/tasks/{a['id']}", json={"status": "done"})
    ruth.patch(f"/api/tasks/{b['id']}/steps/{b['steps'][0]['id']}", json={"done": True})
    ruth.put("/api/wellbeing/checkin", json={"answers": {"tiredness": 1}, "finished": True})
    review = ruth.get("/api/progress/evening").json()
    assert review["done"] == ["Morning check-in", "Review analytics pull request"] and review["tasksDone"] == 2
    assert [x["title"] for x in review["inProgress"]] == ["Prepare demo talking points"]
    assert review["inProgress"][0]["stepsDone"] == 1 and review["inProgress"][0]["steps"] == 3
    assert sorted(x["title"] for x in review["moving"]) == [
        "Call the bank",
        "Prepare demo talking points",
        "Read onboarding module 3",
    ]
    # A task with a set time shows it, so moving it to later today can be seen here.
    times = {x["title"]: x["startMinute"] for x in review["moving"]}
    assert times["Call the bank"] == 17 * 60 and times["Read onboarding module 3"] is None
    ruth.patch(f"/api/tasks/{late['id']}", json={"startMinute": 20 * 60})
    moved = ruth.get("/api/progress/evening").json()["moving"]
    assert next(x for x in moved if x["title"] == "Call the bank")["startMinute"] == 20 * 60
    ruth.delete(f"/api/tasks/{late['id']}")
    assert review["tomorrow"]["events"] == [{"start": 14 * 60, "title": "Client demo", "source": "Outlook"}]
    assert review["tomorrow"]["tasks"] == 4
    saved = ruth.put(
        "/api/progress/evening",
        json={
            "feeling": "good",
            "wentWell": "The client was happy.",
            "tomorrowNote": "Test the demo laptop before 1:00",
            "finish": True,
        },
    ).json()
    assert saved["reflection"]["feeling"] == "good" and saved["reflection"]["finishedAt"]
    assert store.get("users/ruth/reviews/2026-10-22")["tomorrowNote"] != "Test the demo laptop before 1:00"
    # The next morning, Today shows the note.
    clock_at("2026-10-23T08:30")
    assert ruth.get("/api/today").json()["review"]["note"] == "Test the demo laptop before 1:00"


def test_progress_week_streak_and_milestones(ruth, store, clock_at):
    clock_at("2026-10-22T10:00")  # Thursday
    ruth.get("/api/me")
    store.update(
        "users/ruth",
        {
            "activeDays": ["2026-10-15", "2026-10-16", "2026-10-19", "2026-10-20", "2026-10-21"],
            "createdAt": "2026-09-08T13:00:00Z",
        },
    )
    for day, n in (("2026-10-19", 2), ("2026-10-20", 1)):
        for i in range(n):
            t = ruth.post("/api/tasks", json={"title": f"Task {day} {i}"}).json()
            store.update(f"users/ruth/tasks/{t['id']}", {"status": "done", "doneAt": f"{day}T15:00:00Z"})
    page = ruth.get("/api/progress?range=week").json()
    assert [(b["label"], b["value"]) for b in page["bars"]] == [
        ("Mon", 2),
        ("Tue", 1),
        ("Wed", 0),
        ("Thu", 0),
        ("Fri", None),
    ]
    assert page["insights"][0] == {
        "kind": "totals",
        "values": {"period": "week", "tasks": 3, "sessions": 0, "minutes": 0, "since": "2026-10-19"},
    }
    # Thu 22 (today), Wed... Wed 21, Tue, Mon, then the weekend doesn't break it, then Fri 16, Thu 15.
    assert page["streak"] == 6
    assert [m["title"] for m in page["milestones"]] == ["Started the internship"]
    out = ruth.post(
        "/api/progress/milestones", json={"title": "Present the export feature", "day": "2026-10-31"}
    ).json()
    assert [(m["title"], m["done"]) for m in out] == [
        ("Started the internship", True),
        ("Present the export feature", False),
    ]
    mid = out[1]["id"]
    out = ruth.patch(f"/api/progress/milestones/{mid}", json={"done": True}).json()
    assert out[1]["done"] is True
    assert len(ruth.delete(f"/api/progress/milestones/{mid}").json()) == 1
    month = ruth.get("/api/progress?range=month").json()
    assert [b["label"] for b in month["bars"]] == ["2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19"]
    # Weeks with nothing done yet don't make a "steady weeks" line.
    assert [i["kind"] for i in month["insights"]] == ["totals"]
    assert ruth.get("/api/progress?range=internship").json()["bars"][0]["start"] == "2026-09-07"


def test_report_share_and_mentor_reads_it(ruth, client, store, clock_at):
    clock_at("2026-10-22T10:00")
    as_priya = _mentor(client, ruth)
    t = ruth.post("/api/tasks", json={"title": "Submitted the expense form"}).json()
    ruth.patch(f"/api/tasks/{t['id']}", json={"status": "done"})
    ruth.post("/api/tasks", json={"title": "Finish the export feature", "deadline": "2026-10-27T21:00:00Z"})
    data = ruth.get("/api/progress/report").json()
    assert data["weekStart"] == "2026-10-19" and data["done"] == ["Submitted the expense form"]
    assert (
        data["nextWeek"] == [{"title": "Finish the export feature", "due": "2026-10-27"}]
        and data["mentorName"] == "Priya"
    )
    sent = ruth.post(
        "/api/progress/report/share", json={"markdown": "# Weekly update: Ruth", "weekStart": "2026-10-19"}
    ).json()
    assert sent["toName"] == "Priya"
    over = client.get("/api/mentor", headers=as_priya).json()
    assert [s["name"] for s in over["students"]] == ["Ruth"] and over["reports"][0]["readAt"] is None
    report = client.get(f"/api/mentor/reports/{sent['id']}", headers=as_priya).json()
    assert report["markdown"] == "# Weekly update: Ruth" and report["readAt"]
    assert ruth.get("/api/progress/reports").json()[0]["readAt"]
    assert client.get(f"/api/mentor/reports/{sent['id']}", headers={"Authorization": "Bearer sam"}).status_code == 403
    keys = [t["key"] for t in ruth.get("/api/progress").json()["trophies"] if t["earned"]]
    assert "shared-report" in keys


def test_mentor_sees_students_and_reports_only(ruth, client, clock_at):
    clock_at("2026-10-22T11:00")
    as_priya = _mentor(client, ruth)
    over = client.get("/api/mentor", headers=as_priya).json()
    assert set(over) == {"students", "reports"}
    assert [s["name"] for s in over["students"]] == ["Ruth"]
    assert client.post("/api/mentor/requests/x/read", headers=as_priya).status_code == 404


def test_milestone_empty_values(ruth, store, clock_at):
    clock_at("2026-10-22T10:00")
    ms = ruth.post("/api/progress/milestones", json={"title": "Demo day", "day": "2026-11-17"}).json()
    demo = next(m for m in ms if m["title"] == "Demo day")
    no_day = ruth.post("/api/progress/milestones", json={"title": "Demo day", "day": ""})
    assert no_day.status_code == 422 and "date" in str(no_day.json()["error"]["fields"])
    assert ruth.post("/api/progress/milestones", json={"title": "  ", "day": "2026-11-17"}).status_code == 422
    path = f"/api/progress/milestones/{demo['id']}"
    kept = ruth.patch(path, json={"title": None, "day": None, "done": None})
    assert kept.status_code == 200 and next(m for m in kept.json() if m["id"] == demo["id"])["day"] == "2026-11-17"
    assert ruth.patch(path, json={"day": ""}).status_code == 422
    # A milestone saved earlier with an empty date still shows, and Progress opens.
    store.update(f"users/ruth/milestones/{demo['id']}", {"day": None, "title": None})
    assert ruth.get("/api/progress?range=week").status_code == 200
    shown = next(m for m in ruth.get("/api/progress/milestones").json() if m["id"] == demo["id"])
    assert shown["title"] == "Milestone" and shown["day"] == "2026-10-22"


def test_evening_review_after_midnight(ruth, clock_at):
    clock_at("2026-10-22T09:00")
    done = ruth.post("/api/tasks", json={"title": "Send the summary", "day": "2026-10-22"}).json()
    ruth.post("/api/tasks", json={"title": "Fix the chart", "day": "2026-10-22", "minutes": 40})
    clock_at("2026-10-22T17:00")
    ruth.patch(f"/api/tasks/{done['id']}", json={"status": "done"})
    clock_at("2026-10-23T00:40")  # after midnight, Fix the chart has moved to the new day
    ruth.get("/api/plans/today")
    review = ruth.get("/api/progress/evening").json()
    assert review["day"] == "2026-10-22" and review["done"] == ["Send the summary"]
    assert [m["title"] for m in review["moving"]] == ["Fix the chart"]
    assert review["tomorrow"]["day"] == "2026-10-23" and review["tomorrow"]["tasks"] == 1
    saved = ruth.put("/api/progress/evening", json={"feeling": "good", "finish": True}).json()
    assert saved["day"] == "2026-10-22" and saved["reflection"]["feeling"] == "good"
    clock_at("2026-10-23T04:30")  # from 4 AM it's the new day's review
    assert ruth.get("/api/progress/evening").json()["day"] == "2026-10-23"
