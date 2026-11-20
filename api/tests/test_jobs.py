from datetime import datetime
from zoneinfo import ZoneInfo

from boost.jobs import mail
from boost.jobs.runner import run_all

TZ = ZoneInfo("America/Toronto")


def test_deadline_reminder_once(ruth, store, clock_at, monkeypatch):
    sent = []
    monkeypatch.setattr(mail, "send", lambda to, subject, text, link=None, **_: sent.append(subject) or True)
    clock_at("2026-10-22T08:00")
    task = ruth.post(
        "/api/tasks",
        json={
            "title": "Expense form",
            "deadline": "2026-10-23T17:00:00-04:00",
            "reminders": [1440],
            "emailReminders": True,
        },
    ).json()
    run_all(store, datetime(2026, 10, 22, 16, 0, tzinfo=TZ))  # more than a day before
    assert ruth.get("/api/notices").json() == []
    run_all(store, datetime(2026, 10, 22, 17, 1, tzinfo=TZ))
    run_all(store, datetime(2026, 10, 22, 17, 5, tzinfo=TZ))  # not twice
    notices = ruth.get("/api/notices").json()
    assert [n["title"] for n in notices] == ["Expense form is due tomorrow"]
    assert notices[0]["detail"] == "Reminder you set: 1 day before" and notices[0]["link"] == f"/tasks/{task['id']}"
    assert sent == ["Expense form is due tomorrow"]  # 5 pm is before quiet hours (6 pm), so one email


def test_email_respects_quiet_hours(ruth, store, clock_at, monkeypatch):
    sent = []
    monkeypatch.setattr(mail, "send", lambda to, subject, text, link=None, **_: sent.append(subject) or True)
    clock_at("2026-10-22T08:00")
    ruth.post(
        "/api/tasks",
        json={
            "title": "Send slides",
            "deadline": "2026-10-22T20:00:00-04:00",
            "reminders": [60],
            "emailReminders": True,
        },
    )
    run_all(store, datetime(2026, 10, 22, 19, 0, tzinfo=TZ))  # 7 pm: in quiet hours
    assert sent == [] and len(ruth.get("/api/notices").json()) == 1
    ruth.post(
        "/api/tasks",
        json={"title": "Book room", "deadline": "2026-10-22T15:00:00-04:00", "reminders": [60], "emailReminders": True},
    )
    run_all(store, datetime(2026, 10, 22, 14, 0, tzinfo=TZ))
    assert sent == ["Book room is due today at 3:00 PM"]


def test_checkin_prompt_and_tidy(ruth, store, clock_at):
    notes = ruth.get("/api/me").json()["notifications"]
    notes["checkin"] = True
    ruth.put("/api/me/notifications", json=notes)
    run_all(store, datetime(2026, 10, 22, 9, 0, tzinfo=TZ))
    assert ruth.get("/api/notices").json() == []
    run_all(store, datetime(2026, 10, 22, 10, 30, tzinfo=TZ))
    assert ruth.get("/api/notices").json()[0]["title"] == "How is your energy today?"

    store.set("users/ruth/captures/old", {"kind": "text", "createdAt": "2026-08-01T10:00:00Z", "day": "2026-08-01"})
    store.set(
        "users/ruth/meetings/m1", {"title": "Old", "createdAt": "2026-08-01T10:00:00Z", "paragraphs": [{"id": "p0"}]}
    )
    run_all(store, datetime(2026, 10, 22, 11, 0, tzinfo=TZ))
    assert store.get("users/ruth/captures/old") is None
    assert store.get("users/ruth/meetings/m1")["paragraphs"] == []
