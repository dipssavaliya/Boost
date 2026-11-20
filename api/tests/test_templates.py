from datetime import datetime
from zoneinfo import ZoneInfo

TZ = ZoneInfo("America/Toronto")

WEEKLY_UPDATE = {
    "name": "Weekly update for Priya",
    "listId": "work",
    "tags": ["#Mentor", "weekly"],
    "when": "timed",
    "weekdays": [4],
    "startMinute": 14 * 60,
    "minutes": 22,
    "deadlineMinute": 15 * 60,
    "reminders": [60],
    "emailReminders": True,
    "difficulty": "easy",
    "notes": "Priya likes short bullet points.",
    "steps": [
        {"title": "Open this week's report in Progress", "minutes": 5, "difficulty": "easy"},
        {"title": "Send it to Priya before 3:00", "minutes": 2, "difficulty": "easy"},
    ],
}


def test_template_makes_a_task_on_its_next_day(ruth, clock_at):
    clock_at("2026-10-22T10:00")  # a Thursday
    t = ruth.post("/api/templates", json=WEEKLY_UPDATE).json()
    assert t["kind"] == "template" and t["tags"] == ["mentor", "weekly"] and len(t["steps"]) == 2
    assert t["notes"] == "Priya likes short bullet points."
    made = ruth.post(f"/api/templates/{t['id']}/use", json={}).json()
    task = made["task"]
    assert task["day"] == "2026-10-23" and task["startMinute"] == 14 * 60 and task["when"] == "timed"
    assert task["deadline"] == "2026-10-23T19:00:00Z"  # 3 pm in Toronto
    assert task["templateId"] == t["id"] and task["source"] == "template"
    assert [s["title"] for s in task["steps"]] == [
        "Open this week's report in Progress",
        "Send it to Priya before 3:00",
    ]
    assert task["notes"] == "Priya likes short bullet points." and task["reminders"] == [60]
    # A chosen day wins.
    assert ruth.post(f"/api/templates/{t['id']}/use", json={"day": "2026-10-30"}).json()["task"]["day"] == "2026-10-30"


def test_routine_goes_to_tomorrow_and_repeats(ruth, store, clock_at):
    from boost.jobs.runner import run_all

    clock_at("2026-10-22T10:00")
    r = ruth.post(
        "/api/templates",
        json={
            "kind": "routine",
            "name": "Start-of-day routine",
            "when": "timed",
            "weekdays": [0, 1, 2, 3, 4],
            "startMinute": 9 * 60,
            "reminders": [0],
            "repeat": True,
        },
    ).json()
    assert r["reminders"] == [0]
    made = ruth.post(f"/api/templates/{r['id']}/use", json={}).json()["task"]
    assert made["day"] == "2026-10-23" and made["source"] == "routine"
    # Friday evening: Saturday isn't one of its days, so nothing is added.
    run_all(store, datetime(2026, 10, 23, 18, 0, tzinfo=TZ))
    days = sorted(t["day"] for t in store.query("users/ruth/tasks"))
    assert days == ["2026-10-23"]
    # Sunday evening: Monday's copy is added, once.
    run_all(store, datetime(2026, 10, 25, 18, 0, tzinfo=TZ))
    run_all(store, datetime(2026, 10, 25, 19, 0, tzinfo=TZ))
    days = sorted(t["day"] for t in store.query("users/ruth/tasks"))
    assert days == ["2026-10-23", "2026-10-26"]


def test_template_edit_and_delete(ruth, clock_at):
    clock_at("2026-10-22T10:00")
    t = ruth.post("/api/templates", json=WEEKLY_UPDATE).json()
    changed = ruth.patch(
        f"/api/templates/{t['id']}", json={"name": "Friday update", "when": "anytime", "steps": [{"title": "Write it"}]}
    ).json()
    assert changed["name"] == "Friday update" and changed["startMinute"] is None
    assert [s["title"] for s in changed["steps"]] == ["Write it"]
    assert ruth.patch(f"/api/templates/{t['id']}", json={"when": "timed"}).status_code == 400
    assert [x["name"] for x in ruth.get("/api/templates").json()] == ["Friday update"]
    assert ruth.delete(f"/api/templates/{t['id']}").status_code == 204
    assert ruth.get(f"/api/templates/{t['id']}").status_code == 404


def test_reminder_at_start_time(ruth, store, clock_at):
    from boost.jobs.runner import run_all

    clock_at("2026-10-22T08:00")
    ruth.post(
        "/api/tasks", json={"title": "Stand-up notes", "day": "2026-10-22", "startMinute": 9 * 60, "reminders": [0, 15]}
    )
    run_all(store, datetime(2026, 10, 22, 8, 46, tzinfo=TZ))
    run_all(store, datetime(2026, 10, 22, 9, 0, tzinfo=TZ))
    titles = sorted(n["title"] for n in ruth.get("/api/notices").json())
    assert titles == ["Stand-up notes starts at 9:00 AM", "Time to start: Stand-up notes"]


def test_done_count_is_this_week(ruth, store, clock_at):
    clock_at("2026-10-22T10:00")
    old = ruth.post("/api/tasks", json={"title": "Old"}).json()
    store.update(f"users/ruth/tasks/{old['id']}", {"status": "done", "doneAt": "2026-10-10T15:00:00Z"})
    new = ruth.post("/api/tasks", json={"title": "New"}).json()
    ruth.patch(f"/api/tasks/{new['id']}", json={"status": "done"})
    summary = ruth.get("/api/tasks/summary").json()
    assert summary["views"]["done"] == 1 and summary["weekStart"] == "2026-10-19"
