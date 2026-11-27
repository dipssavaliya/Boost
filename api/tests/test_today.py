def test_morning_review(ruth, clock_at, store):
    clock_at("2026-10-21T15:00")
    a = ruth.post("/api/tasks", json={"title": "Done yesterday"}).json()
    ruth.patch(f"/api/tasks/{a['id']}", json={"status": "done"})
    ruth.post("/api/focus/start", json={"title": "Report", "minutes": 30})
    clock_at("2026-10-21T15:25")
    ruth.post("/api/focus/finish", json={"outcome": "done"})
    clock_at("2026-10-22T09:00")
    info = ruth.get("/api/today").json()
    review = info["review"]
    assert review["yesterdayDone"] == 1 and review["focusMinutes"] == 25 and review["hidden"] is False
    ruth.post("/api/today/review/hide")
    assert ruth.get("/api/today").json()["review"]["hidden"] is True
    ruth.post("/api/today/review/show")
    assert ruth.get("/api/today").json()["review"]["hidden"] is False


def test_body_reminder_cycle(ruth, clock_at):
    clock_at("2026-10-22T08:30")  # before 9:00: nothing
    assert ruth.get("/api/today").json()["body"] is None
    clock_at("2026-10-22T10:01")  # water would be due by now, but Today never asks about water
    assert ruth.get("/api/today").json()["body"] is None
    clock_at("2026-10-22T10:31")  # 90 minutes after the day starts
    card = ruth.get("/api/today").json()["body"]
    assert card["kind"] == "move" and card["state"] == "due"
    logged = ruth.post("/api/today/body/move/log").json()
    card = ruth.get("/api/today").json()["body"]
    assert card["state"] == "logged" and card["nextAt"] == "2026-10-22T16:01:00Z"
    assert ruth.delete(f"/api/today/body/logs/{logged['id']}").status_code == 204
    assert ruth.get("/api/today").json()["body"]["state"] == "due"
    until = ruth.post("/api/today/body/move/snooze", json={"minutes": 15}).json()["until"]
    assert until == "2026-10-22T14:46:00Z"
    assert ruth.get("/api/today").json()["body"]["state"] == "snoozed"
    clock_at("2026-10-22T10:50")
    assert ruth.get("/api/today").json()["body"]["state"] == "due"
    # Hidden from Today, then shown again.
    ruth.patch("/api/me/today-cards", json={"water": False})
    assert ruth.get("/api/today").json()["body"] is None
    ruth.patch("/api/me/today-cards", json={"water": True})
    assert ruth.get("/api/today").json()["body"]["kind"] == "move"


def test_water_logged_on_a_break_doesnt_show_on_today(ruth, clock_at):
    clock_at("2026-10-22T09:20")
    ruth.post("/api/today/body/water/log")
    assert ruth.get("/api/today").json()["body"] is None


def test_quiet_during_focus_and_weekends(ruth, clock_at):
    clock_at("2026-10-22T10:30")
    ruth.post("/api/focus/start", json={"title": "Deep work", "minutes": 45})
    assert ruth.get("/api/today").json()["body"] is None
    clock_at("2026-10-24T11:00")  # Saturday
    ruth.post("/api/focus/finish", json={"outcome": "stopped"})
    assert ruth.get("/api/today").json()["body"] is None


def test_lunch_and_captures(ruth, clock_at):
    body = ruth.get("/api/me").json()["bodyReminders"]
    body["water"]["on"] = False
    body["move"]["on"] = False
    body["rest"]["on"] = False
    ruth.put("/api/me/body-reminders", json=body)
    clock_at("2026-10-22T12:05")
    assert ruth.get("/api/today").json()["body"]["kind"] == "eat"
    clock_at("2026-10-22T09:32")
    ruth.post("/api/captures", data={"kind": "text", "note": "Ask Priya about staging access"})
    info = ruth.get("/api/today").json()
    assert info["captures"][0]["label"] == "Ask Priya about staging access" and info["captures"][0]["minute"] == 572
    assert info["checkin"] == {"show": True, "done": False}


def test_first_review_of_the_day_counts_moved_tasks(ruth, clock_at):
    clock_at("2026-10-21T10:00")
    ruth.post("/api/tasks", json={"title": "Unfinished", "day": "2026-10-21"})
    ruth.get("/api/plans/today")
    clock_at("2026-10-22T08:30")
    # The very first thing opened today is the morning review, before any task list.
    assert ruth.get("/api/today").json()["review"]["movedCount"] == 1
