"""Events added straight to the calendar, and the event preview (description, time, links)."""

import httpx

from boost.common.clock import now
from boost.connections import providers


def add(client, **extra):
    body = {
        "title": "Dentist",
        "day": "2026-10-22",
        "startMinute": 15 * 60,
        "endMinute": 16 * 60,
        "description": "Bring the insurance card.\nRoom details: https://example.org/clinic",
        "location": "Main St clinic",
        "link": "https://teams.microsoft.com/l/meetup-join/abc",
        **extra,
    }
    return client.post("/api/events", json=body)


def test_an_event_is_not_a_task(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    res = add(ruth)
    assert res.status_code == 201
    event = res.json()
    assert event["id"].startswith("boost-") and event["editable"] is True
    assert (event["day"], event["start"], event["end"], event["allDay"]) == ("2026-10-22", 900, 960, False)
    assert event["joinUrl"] == "https://teams.microsoft.com/l/meetup-join/abc"
    assert event["links"] == ["https://example.org/clinic"]
    assert event["source"] == "Boost"

    # Nothing new in Tasks.
    assert ruth.get("/api/tasks").json() == []
    # It is on the calendar and holds its time in the day's plan.
    cal = ruth.get("/api/calendar?start=2026-10-22&days=1").json()
    blocks = [b for b in cal["days"][0]["blocks"] if b["kind"] == "event"]
    assert blocks[0]["event"]["title"] == "Dentist" and blocks[0]["start"] == 900
    assert blocks[0]["event"]["description"].startswith("Bring the insurance card.")
    plan = ruth.get("/api/plans/2026-10-22").json()
    assert any(b["kind"] == "event" and b["start"] == 900 for b in plan["blocks"])

    assert ruth.get(f"/api/events/{event['id']}").json()["title"] == "Dentist"


def test_edit_and_delete_your_own_event(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    event = add(ruth).json()
    changed = ruth.patch(
        f"/api/events/{event['id']}",
        json={
            "details": {"title": "Dentist (moved)", "day": "2026-10-23", "startMinute": 600, "endMinute": 630},
            "colour": "health",
        },
    ).json()
    assert (changed["title"], changed["day"], changed["start"], changed["end"]) == (
        "Dentist (moved)",
        "2026-10-23",
        600,
        630,
    )
    assert changed["description"] is None and changed["joinUrl"] is None and changed["colour"] == "health"
    day = ruth.get("/api/calendar?start=2026-10-22&days=2").json()["days"]
    assert not [b for b in day[0]["blocks"] if b["kind"] == "event"]
    assert [b["event"]["title"] for b in day[1]["blocks"] if b["kind"] == "event"] == ["Dentist (moved)"]

    assert ruth.delete(f"/api/events/{event['id']}").status_code == 204
    assert ruth.get(f"/api/events/{event['id']}").status_code == 404


def test_all_day_event(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    event = add(ruth, title="Team offsite", allDay=True, link=None, description=None).json()
    assert event["allDay"] is True and event["day"] == "2026-10-22"
    cal = ruth.get("/api/calendar?start=2026-10-22&days=2").json()
    assert [e["title"] for e in cal["days"][0]["allDayEvents"]] == ["Team offsite"]
    assert cal["days"][1]["allDayEvents"] == []


def test_event_form_checks(ruth):
    assert add(ruth, endMinute=14 * 60).status_code == 422  # ends before it starts
    assert add(ruth, startMinute=None).status_code == 422
    assert add(ruth, link="teams meeting").status_code == 422
    assert add(ruth, link="javascript:alert(1)").status_code == 422
    assert add(ruth, title="   ").status_code == 422


def test_imported_events_change_at_their_source(ruth, store, clock_at):
    clock_at("2026-10-22T08:00")
    store.set(
        "users/ruth/events/google-1",
        {
            "provider": "google",
            "title": "Client review",
            "start": "2026-10-22T18:00:00Z",
            "end": "2026-10-22T19:00:00Z",
            "joinUrl": "https://meet.google.com/abc-defg-hij",
            "description": "Agenda in https://docs.example.com/agenda and https://meet.google.com/abc-defg-hij",
        },
    )
    event = ruth.get("/api/events/google-1").json()
    assert event["editable"] is False and event["source"] == "Google Calendar"
    assert event["links"] == ["https://docs.example.com/agenda"]  # the join link isn't listed twice
    res = ruth.patch("/api/events/google-1", json={"details": {"title": "x", "day": "2026-10-22", "allDay": True}})
    assert res.status_code == 403 and "other calendar" in res.json()["error"]["message"]
    assert ruth.delete("/api/events/google-1").status_code == 403
    # Personal touches still work.
    assert ruth.patch("/api/events/google-1", json={"icon": "video"}).json()["icon"] == "video"


def test_google_descriptions_and_conference_links(monkeypatch):
    def answer(method, url, **kwargs):
        items = [
            {
                "id": "z1",
                "summary": "Design review",
                "start": {"dateTime": "2026-10-30T14:00:00Z"},
                "end": {"dateTime": "2026-10-30T15:00:00Z"},
                "description": 'Agenda:<br>1. Mock-ups &amp; flows<br><a href="https://zoom.us/j/999">Join Zoom</a>',
                "conferenceData": {"entryPoints": [{"entryPointType": "video", "uri": "https://zoom.us/j/999"}]},
            }
        ]
        return httpx.Response(200, json={"items": items}, request=httpx.Request(method, url))

    monkeypatch.setattr(providers, "_call", answer)
    event = providers.Google().events("tok", now(), now())[0]
    assert event.join_url == "https://zoom.us/j/999"
    assert event.description == "Agenda:\n1. Mock-ups & flows\nJoin Zoom (https://zoom.us/j/999)"


def test_plain_text_keeps_it_short_and_safe():
    assert providers.plain_text(None) is None
    assert providers.plain_text("<script>alert(1)</script>Hello") == "alert(1)Hello"
    assert len(providers.plain_text("x" * 5000)) == 2000
