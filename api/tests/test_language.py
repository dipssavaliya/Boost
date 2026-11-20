"""Notices and emails in the reader's language."""

from datetime import datetime
from zoneinfo import ZoneInfo

from boost.common.language import FRENCH, fill, word
from boost.common.notices import add_notice
from boost.jobs import mail
from boost.jobs.runner import run_all

TZ = ZoneInfo("America/Toronto")


def test_fill_formats_times_days_and_moments():
    assert fill("{name} starts at {time}", {"name": "Report", "time": 870}) == "Report starts at 2:30 PM"
    assert fill("{name} starts at {time}", {"name": "Report", "time": 870}, "fr") == "Report commence à 14 h 30"
    assert fill("Week of {date}", {"date": "2026-11-02"}) == "Week of Monday, November 2"
    assert fill("Week of {date}", {"date": "2026-11-02"}, "fr") == "Semaine du lundi 2 novembre"
    moment = {"name": "Priya", "at": "2026-11-05T19:00:00Z", "n": 30}
    assert fill("{name} offered a time: {at}", moment, time_zone="America/Toronto") == (
        "Priya offered a time: Thursday, November 5 at 2:00 PM"
    )
    assert fill("Reminder you set: {n} days before", {"n": 2}, "fr") == "Rappel que tu as choisi : 2 jours avant"
    # Fixed words named in `translate` are translated too; others stay as written.
    assert fill("Week of {date}", {"date": "2026-11-02"}, "fr", translate=("date",)) == "Semaine du lundi 2 novembre"


def test_every_french_pattern_keeps_its_values():
    import re

    for english, french in FRENCH.items():
        assert set(re.findall(r"\{\w+\}", english)) == set(re.findall(r"\{\w+\}", french)), english
    assert word("Not in the list", "fr") == "Not in the list"


def test_notice_keeps_its_pattern_and_own_words_stay_as_written(store):
    add_notice(store, "ruth", "help", "{name} replied to your help request", note="Sure, {free} at 3?",
               values={"name": "Priya"})  # fmt: skip
    doc = store.query("users/ruth/notices")[0]
    assert doc["title"] == "Priya replied to your help request"
    assert doc["detail"] == "Sure, {free} at 3?"  # a reply is never treated as a pattern
    assert doc["text"] == {
        "title": "{name} replied to your help request",
        "detail": None,
        "values": {"name": "Priya"},
        "translate": [],
    }
    add_notice(store, "ruth", "checkin", "How is your energy today?", detail="Daily check-in")
    plain = [d for d in store.query("users/ruth/notices") if d["kind"] == "checkin"][0]
    assert "text" not in plain and plain["title"] == "How is your energy today?"


def test_notices_come_back_with_their_patterns(ruth, store):
    add_notice(store, "ruth", "meeting", "Notes ready: {title}", "/meetings/m1", values={"title": "Q4 planning"})
    item = ruth.get("/api/notices").json()[0]
    assert item["title"] == "Notes ready: Q4 planning"
    assert item["text"]["title"] == "Notes ready: {title}" and item["text"]["values"] == {"title": "Q4 planning"}
    assert ruth.get("/api/today").json()["notices"][0]["text"]["title"] == "Notes ready: {title}"


def test_reminder_email_in_french(ruth, store, clock_at, monkeypatch):
    sent = []
    monkeypatch.setattr(mail, "send", lambda to, subject, text, link=None, **kw: sent.append((subject, text, kw)))
    clock_at("2026-10-22T08:00")
    prefs = ruth.get("/api/me").json()["preferences"]
    assert ruth.put("/api/me/preferences", json={**prefs, "language": "fr"}).status_code == 200
    ruth.post(
        "/api/tasks",
        json={"title": "Expense form", "deadline": "2026-10-23T17:00:00-04:00", "reminders": [1440],
              "emailReminders": True},
    )  # fmt: skip
    run_all(store, datetime(2026, 10, 22, 17, 1, tzinfo=TZ))
    assert sent == [("Expense form est à rendre demain", "Rappel que tu as choisi : 1 jour avant.", {"language": "fr"})]
    notice = ruth.get("/api/notices").json()[0]
    assert notice["text"]["title"] == "{name} is due tomorrow"
    assert notice["text"]["detail"] == "Reminder you set: 1 day before"
