"""Two-way calendar sync in more detail: moves made in the calendar, sign-ins that stop working,
and how Boost talks to Google Calendar itself."""

import json
from datetime import timedelta
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from boost.common.clock import iso, now, parse_iso
from boost.common.secret_text import seal
from boost.connections import providers, service
from boost.connections.providers import ExternalEvent, ProviderError, TokenRejected
from boost.jobs.runner import sync_calendars


class Calendar:
    """A Google Calendar kept in memory, with real times."""

    def __init__(self):
        self.items: dict[str, dict] = {}
        self.saves = 0
        self.refreshes = 0
        self.rejected_tokens: set[str] = set()
        self.refresh_works = True
        self.lookups = 0
        self.far_away: set[str] = set()  # moved to weeks a sync doesn't list
        self.bin: dict[str, dict] = {}  # deleted, but still found by id (Outlook's Deleted Items)

    @staticmethod
    def ready():
        return True

    def auth_url(self, state):
        return f"https://accounts.example/auth?state={state}"

    def exchange(self, code):
        return {"access_token": "a1", "refresh_token": "r1", "expires_in": 3600}

    def refresh(self, token):
        self.refreshes += 1
        if not self.refresh_works:
            raise TokenRejected()
        return {"access_token": f"a{self.refreshes + 1}", "expires_in": 3600}

    def account(self, token):
        return "ruth@example.com"

    def _check(self, token):
        if token in self.rejected_tokens:
            raise TokenRejected()

    @staticmethod
    def _event(key, ev):
        return ExternalEvent(
            id=key,
            title=ev["title"],
            start=ev["start"],
            end=ev["end"],
            all_day=len(ev["start"]) == 10,
            calendar="Google Calendar",
            boost_task_id=ev.get("task"),
        )

    def events(self, token, start, end):
        self._check(token)
        return [self._event(key, ev) for key, ev in self.items.items() if key not in self.far_away]

    def find_event(self, token, event_id):
        self._check(token)
        self.lookups += 1
        ev = self.items.get(event_id) or self.bin.get(event_id)
        return self._event(event_id, ev) if ev else None

    def save_event(self, token, event_id, task_id, title, start, end):
        self._check(token)
        self.saves += 1
        key = event_id or f"b-{task_id}"
        self.items[key] = {"title": title, "start": start, "end": end, "task": task_id}
        return key

    def delete_event(self, token, event_id):
        self._check(token)
        self.items.pop(event_id, None)
        return True

    def revoke(self, token):
        pass


def later(value: str) -> str:
    return iso(parse_iso(value) + timedelta(hours=1))


@pytest.fixture
def calendar(monkeypatch):
    fake = Calendar()
    monkeypatch.setitem(service.OAUTH, "google", fake)
    return fake


def connect(ruth, client):
    url = ruth.post("/api/connections/google/start").json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    client.get("/api/connections/google/callback", params={"code": "c", "state": state}, follow_redirects=False)


def test_moving_the_event_in_google_moves_the_task(ruth, client, calendar):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post(
        "/api/tasks", json={"title": "Write report", "day": today, "startMinute": 600, "minutes": 45}
    ).json()
    assert ruth.post("/api/connections/google/sync").json()["sent"] == 1
    event = calendar.items[f"b-{task['id']}"]

    # Nothing changed: nothing is sent again.
    assert ruth.post("/api/connections/google/sync").json()["sent"] == 0
    assert calendar.saves == 1

    # The intern drags it an hour later and renames it in Google Calendar.
    first = event["start"]
    event.update(title="Write the report", start=later(event["start"]), end=later(event["end"]))
    result = ruth.post("/api/connections/google/sync").json()
    assert result["updated"] == 1 and result["sent"] == 0
    moved = ruth.get(f"/api/tasks/{task['id']}").json()
    assert moved["startMinute"] == 660 and moved["minutes"] == 45 and moved["title"] == "Write the report"

    # And the next sync doesn't send it back the old way.
    assert ruth.post("/api/connections/google/sync").json()["sent"] == 0

    # A change made in Boost goes to Google.
    ruth.patch(f"/api/tasks/{task['id']}", json={"startMinute": 720})
    assert ruth.post("/api/connections/google/sync").json()["sent"] == 1
    assert calendar.items[f"b-{task['id']}"]["start"] == later(later(first))
    assert ruth.get(f"/api/tasks/{task['id']}").json()["startMinute"] == 720


def test_finished_tasks_stay_and_let_go_ones_leave(ruth, client, calendar):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    done = ruth.post("/api/tasks", json={"title": "Send notes", "day": today, "startMinute": 540, "minutes": 15}).json()
    drop = ruth.post("/api/tasks", json={"title": "Old idea", "day": today, "startMinute": 780, "minutes": 30}).json()
    ruth.post("/api/connections/google/sync")
    assert {f"b-{done['id']}", f"b-{drop['id']}"} <= set(calendar.items)

    ruth.patch(f"/api/tasks/{done['id']}", json={"status": "done"})
    ruth.patch(f"/api/tasks/{drop['id']}", json={"status": "letGo"})
    ruth.post("/api/connections/google/sync")
    assert f"b-{done['id']}" in calendar.items  # it happened, so it stays in the calendar
    assert f"b-{drop['id']}" not in calendar.items


def test_deleted_in_google_deletes_the_task(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Review", "day": today, "startMinute": 600, "minutes": 30}).json()
    keep = ruth.post("/api/tasks", json={"title": "Lunch walk", "day": today, "startMinute": 720}).json()
    ruth.post("/api/connections/google/sync")
    calendar.items.pop(f"b-{task['id']}")

    result = ruth.post("/api/connections/google/sync").json()
    assert result["removed"] == 1 and result["sent"] == 0
    assert ruth.get(f"/api/tasks/{task['id']}").status_code == 404
    day = ruth.get("/api/calendar", params={"start": today, "days": 1}).json()["days"][0]
    assert [b["task"]["title"] for b in day["blocks"] if b.get("task")] == ["Lunch walk"]
    # Not sent back, and nothing else waits to be sent.
    assert f"b-{task['id']}" not in calendar.items and f"b-{keep['id']}" in calendar.items
    assert not store.get("users/ruth/connections/google").get("pushPending")
    assert task["id"] not in store.get("users/ruth/connections/google")["pushed"]
    again = ruth.post("/api/connections/google/sync").json()
    assert (again["sent"], again["removed"], again["updated"]) == (0, 0, 0)


def test_finished_task_deleted_in_google_goes_too(ruth, client, calendar):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Send notes", "day": today, "startMinute": 540}).json()
    ruth.post("/api/connections/google/sync")
    ruth.patch(f"/api/tasks/{task['id']}", json={"status": "done"})
    ruth.post("/api/connections/google/sync")
    calendar.items.pop(f"b-{task['id']}")
    assert ruth.post("/api/connections/google/sync").json()["removed"] == 1
    assert ruth.get(f"/api/tasks/{task['id']}").status_code == 404


def test_moved_to_another_week_in_google_is_not_a_delete(ruth, client, calendar):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Review", "day": today, "startMinute": 600, "minutes": 30}).json()
    ruth.post("/api/connections/google/sync")
    key = f"b-{task['id']}"
    sent = calendar.items[key]
    far = lambda v: iso(parse_iso(v) + timedelta(days=60))  # noqa: E731
    sent.update(start=far(sent["start"]), end=far(sent["end"]))
    calendar.far_away.add(key)

    result = ruth.post("/api/connections/google/sync").json()
    assert result["removed"] == 0 and result["updated"] == 1
    moved = ruth.get(f"/api/tasks/{task['id']}").json()
    assert moved["day"] == parse_iso(sent["start"]).date().isoformat()


def test_changed_in_boost_after_deleted_in_google_is_sent_again(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Review", "day": today, "startMinute": 600, "minutes": 30}).json()
    ruth.post("/api/connections/google/sync")
    calendar.items.pop(f"b-{task['id']}")
    # Before the next sync, the intern gives it a new time in Boost: Boost's change is the newer one.
    ruth.patch(f"/api/tasks/{task['id']}", json={"startMinute": 660})
    result = ruth.post("/api/connections/google/sync").json()
    assert result["sent"] == 1 and result["removed"] == 0
    assert ruth.get(f"/api/tasks/{task['id']}").json()["startMinute"] == 660
    assert f"b-{task['id']}" in calendar.items


def test_in_the_bin_counts_as_deleted(ruth, client, calendar):
    """Outlook keeps deleted events in Deleted Items, where they can still be found by id."""
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Review", "day": today, "startMinute": 600, "minutes": 30}).json()
    ruth.post("/api/connections/google/sync")
    key = f"b-{task['id']}"
    calendar.bin[key] = calendar.items.pop(key)
    assert ruth.post("/api/connections/google/sync").json()["removed"] == 1
    assert ruth.get(f"/api/tasks/{task['id']}").status_code == 404


def test_only_missing_events_are_looked_up(ruth, client, calendar):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    for minute in (540, 600, 660):
        ruth.post("/api/tasks", json={"title": f"Task {minute}", "day": today, "startMinute": minute})
    ruth.post("/api/connections/google/sync")
    ruth.post("/api/connections/google/sync")
    assert calendar.lookups == 0


def test_already_in_google_after_connecting_again_is_not_doubled(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Review", "day": today, "startMinute": 600, "minutes": 30}).json()
    ruth.post("/api/connections/google/sync")
    calendar.items["old-1"] = calendar.items.pop(f"b-{task['id']}")  # the event from the first connection
    # Connected again: Boost starts a new list of sent events, and finds the one already in Google.
    connect(ruth, client)
    assert ruth.post("/api/connections/google/sync").json()["sent"] == 0
    assert list(calendar.items) == ["old-1"]
    assert store.get("users/ruth/connections/google")["pushed"][task["id"]]["id"] == "old-1"
    # And deleting the task in Boost now takes that event out of Google.
    ruth.delete(f"/api/tasks/{task['id']}")
    ruth.post("/api/connections/google/sync")
    assert calendar.items == {}


def test_older_connections_keep_working(ruth, client, calendar, store):
    """Connections made before Boost kept the sent times hold only the event id."""
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Review", "day": today, "startMinute": 600, "minutes": 30}).json()
    calendar.items["old-1"] = {"title": "Review", "start": "x", "end": "y", "task": task["id"]}
    store.update("users/ruth/connections/google", {"pushed": {task["id"]: "old-1"}})
    assert ruth.post("/api/connections/google/sync").json()["sent"] == 1
    assert calendar.items["old-1"]["start"] != "x" and f"b-{task['id']}" not in calendar.items
    assert store.get("users/ruth/connections/google")["pushed"][task["id"]]["id"] == "old-1"


def test_a_rejected_sign_in_is_renewed_once(ruth, client, calendar, store):
    connect(ruth, client)
    calendar.rejected_tokens.add("a1")  # still in date, but Google says no
    result = ruth.post("/api/connections/google/sync").json()
    assert "error" not in result and calendar.refreshes == 1
    status = {c["provider"]: c for c in result["connections"]}["google"]
    assert status["status"] == "connected"


def test_taken_back_access_asks_to_connect_again(ruth, client, calendar, store, clock_at):
    connect(ruth, client)
    calendar.rejected_tokens.add("a1")
    calendar.refresh_works = False
    result = ruth.post("/api/connections/google/sync").json()
    google = {c["provider"]: c for c in result["connections"]}["google"]
    assert google["status"] == "error" and "Disconnect, then Connect" in google["error"]

    # The background jobs leave it alone: only the intern can connect again.
    tries = calendar.refreshes
    sync_calendars(store, "ruth", {}, now() + timedelta(hours=3))
    assert calendar.refreshes == tries


def test_a_passing_failure_is_tried_again_later(ruth, client, calendar, store, monkeypatch):
    connect(ruth, client)
    original = calendar.events
    monkeypatch.setattr(calendar, "events", lambda *a: (_ for _ in ()).throw(ProviderError()))
    ruth.post("/api/connections/google/sync")
    assert store.get("users/ruth/connections/google")["status"] == "error"

    monkeypatch.setattr(calendar, "events", original)
    sync_calendars(store, "ruth", {}, now() + timedelta(minutes=10))
    assert store.get("users/ruth/connections/google")["status"] == "error"  # too soon
    sync_calendars(store, "ruth", {}, now() + timedelta(hours=2))
    assert store.get("users/ruth/connections/google")["status"] == "connected"


def test_unchanged_events_are_not_written_again(ruth, client, calendar, store, monkeypatch):
    calendar.items["m1"] = {"title": "Standup", "start": iso(now()), "end": iso(now() + timedelta(minutes=15))}
    connect(ruth, client)
    writes = []
    real_set = store.set
    monkeypatch.setattr(store, "set", lambda path, data: writes.append(path) or real_set(path, data))
    ruth.post("/api/connections/google/sync")
    assert not [p for p in writes if "/events/" in p]
    calendar.items["m1"]["title"] = "Standup (moved room)"
    ruth.post("/api/connections/google/sync")
    assert len([p for p in writes if "/events/" in p]) == 1


# ---------- Google Calendar itself ----------
class GoogleServer:
    """Answers like the Google Calendar web service."""

    def __init__(self, items=None):
        self.items = items or []
        self.calls: list[tuple[str, str, dict | None]] = []
        self.answers: dict[tuple[str, str], int] = {}

    def __call__(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs.get("json")))
        request = httpx.Request(method, url)
        status = self.answers.get((method, url.rsplit("/", 1)[-1]))
        if status:
            return httpx.Response(status, json={}, request=request)
        if method == "GET":
            return httpx.Response(200, json={"items": self.items}, request=request)
        if method == "POST":
            return httpx.Response(200, json={"id": "new-1"}, request=request)
        return httpx.Response(200, json={}, request=request)


def test_google_leaves_out_declined_and_working_location(monkeypatch):
    server = GoogleServer(
        [
            {
                "id": "a",
                "summary": "Standup",
                "start": {"dateTime": "2026-10-30T09:00:00-04:00"},
                "end": {"dateTime": "2026-10-30T09:15:00-04:00"},
                "hangoutLink": "https://meet.example/abc",
            },
            {
                "id": "b",
                "summary": "Home",
                "eventType": "workingLocation",
                "start": {"date": "2026-10-30"},
                "end": {"date": "2026-10-31"},
            },
            {
                "id": "c",
                "summary": "Optional talk",
                "start": {"dateTime": "2026-10-30T12:00:00Z"},
                "end": {"dateTime": "2026-10-30T13:00:00Z"},
                "attendees": [{"email": "ruth@example.com", "self": True, "responseStatus": "declined"}],
            },
            {"id": "d", "status": "cancelled"},
            {
                "id": "e",
                "start": {"date": "2026-10-31"},
                "end": {"date": "2026-11-01"},
                "extendedProperties": {"private": {"boostTaskId": "t9"}},
            },
        ]
    )
    monkeypatch.setattr(providers, "_call", server)
    found = providers.Google().events("tok", now(), now() + timedelta(days=1))
    assert [e.id for e in found] == ["a", "e"]
    assert found[0].start == "2026-10-30T13:00:00Z" and found[0].join_url == "https://meet.example/abc"
    assert found[1].all_day and found[1].title == "Busy" and found[1].boost_task_id == "t9"


def test_google_saving_and_deleting(monkeypatch):
    server = GoogleServer()
    monkeypatch.setattr(providers, "_call", server)
    google = providers.Google()
    assert google.save_event("tok", "ev1", "t1", "Write", "2026-10-30T14:00:00Z", "2026-10-30T14:45:00Z") == "ev1"
    method, _, body = server.calls[-1]
    # Never "status": a deleted event is not brought back.
    assert method == "PATCH" and "status" not in body
    assert body["extendedProperties"]["private"]["boostTaskId"] == "t1"

    # Gone from Google: it is made again.
    server.answers[("PATCH", "ev2")] = 404
    assert google.save_event("tok", "ev2", "t1", "Write", "2026-10-30T14:00:00Z", "2026-10-30T14:45:00Z") == "new-1"

    server.answers[("DELETE", "ev3")] = 410
    assert google.delete_event("tok", "ev3") is True
    server.answers[("DELETE", "ev4")] = 503
    assert google.delete_event("tok", "ev4") is False  # kept, and tried again next time
    server.answers[("DELETE", "ev5")] = 401
    with pytest.raises(TokenRejected):
        google.delete_event("tok", "ev5")


def test_finding_one_event(monkeypatch):
    answers = {
        "here": (
            200,
            {
                "id": "here",
                "summary": "Write",
                "start": {"dateTime": "2026-10-30T14:00:00Z"},
                "end": {"dateTime": "2026-10-30T14:45:00Z"},
                "extendedProperties": {"private": {"boostTaskId": "t1"}},
            },
        ),
        "cancelled": (200, {"id": "cancelled", "status": "cancelled"}),
        "gone": (404, {}),
        "purged": (410, {}),
        "busy": (503, {}),
        "expired": (401, {}),
    }

    def server(method, url, **kwargs):
        status, body = answers[url.rsplit("/", 1)[-1]]
        return httpx.Response(status, json=body, request=httpx.Request(method, url))

    monkeypatch.setattr(providers, "_call", server)
    google = providers.Google()
    found = google.find_event("tok", "here")
    assert found.boost_task_id == "t1" and found.start == "2026-10-30T14:00:00Z"
    assert google.find_event("tok", "cancelled") is None  # deleted in Google
    assert google.find_event("tok", "gone") is None and google.find_event("tok", "purged") is None
    with pytest.raises(ProviderError):
        google.find_event("tok", "busy")  # not sure, so nothing is deleted this time
    with pytest.raises(TokenRejected):
        google.find_event("tok", "expired")


def test_finding_one_outlook_event(monkeypatch):
    seen = {}

    def server(method, url, **kwargs):
        seen.update(url=url, params=kwargs.get("params"), headers=kwargs.get("headers"))
        if url.endswith("/gone"):
            return httpx.Response(404, json={}, request=httpx.Request(method, url))
        item = {
            "id": "ev1",
            "subject": "Write",
            "start": {"dateTime": "2026-10-30T14:00:00.0000000"},
            "end": {"dateTime": "2026-10-30T14:45:00.0000000"},
            "isAllDay": False,
            "isCancelled": url.endswith("/cancelled"),
            "singleValueExtendedProperties": [{"id": providers.TASK_PROPERTY, "value": "t1"}],
        }
        return httpx.Response(200, json=item, request=httpx.Request(method, url))

    monkeypatch.setattr(providers, "_call", server)
    outlook = providers.Outlook()
    found = outlook.find_event("tok", "ev1")
    assert seen["url"].endswith("/me/events/ev1") and "UTC" in seen["headers"]["Prefer"]
    assert found.boost_task_id == "t1" and found.start == "2026-10-30T14:00:00Z"
    assert outlook.find_event("tok", "gone") is None
    assert outlook.find_event("tok", "cancelled") is None


def test_google_refresh_turned_down_means_connect_again(monkeypatch):
    def answer(method, url, **kwargs):
        return httpx.Response(400, json={"error": "invalid_grant"}, request=httpx.Request(method, url))

    monkeypatch.setattr(providers, "_call", answer)
    with pytest.raises(TokenRejected):
        providers.Google().refresh("r1")
    with pytest.raises(ProviderError) as caught:
        providers.Google().exchange("bad-code")
    assert not isinstance(caught.value, TokenRejected)


def test_no_network_is_a_calendar_error_not_a_crash(monkeypatch):
    def offline(method, url, **kwargs):
        raise httpx.ConnectError("no network")

    monkeypatch.setattr(providers.httpx, "request", offline)
    with pytest.raises(ProviderError):
        providers.Google().events("tok", now(), now() + timedelta(days=1))
    assert providers.Google().account("tok") is None


def test_sealed_tokens_still_read(store):
    """Tokens saved by earlier versions are read the same way."""
    store.set(
        "users/ruth/connections/google",
        {
            "status": "connected",
            "tokens": seal(json.dumps({"access": "x", "refresh": "r", "expiresAt": iso(now() + timedelta(hours=1))})),
        },
    )
    conn = service.Connections(store, "ruth", None)
    assert conn._access_token("google", store.get("users/ruth/connections/google")) == "x"


def test_a_new_timed_task_goes_to_google_at_the_next_run(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    # An Inbox task has no day, so nothing goes to the calendar.
    ruth.post("/api/tasks", json={"title": "Read notes"})
    assert not store.get("users/ruth/connections/google").get("pushPending")
    # One with a set time is sent at the next background run, not after the usual 15 minutes.
    task = ruth.post("/api/tasks", json={"title": "Team meet", "day": today, "startMinute": 900}).json()
    assert store.get("users/ruth/connections/google")["pushPending"] is True
    sync_calendars(store, "ruth", {}, now() + timedelta(minutes=1))
    assert f"b-{task['id']}" in calendar.items
    assert store.get("users/ruth/connections/google")["pushPending"] is False
    # Removing it reaches Google the same way.
    ruth.delete(f"/api/tasks/{task['id']}")
    sync_calendars(store, "ruth", {}, now() + timedelta(minutes=2))
    assert f"b-{task['id']}" not in calendar.items


def test_taken_off_the_calendar_in_boost_leaves_google_and_keeps_the_task(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Call the bank", "day": today, "startMinute": 840}).json()
    ruth.post("/api/connections/google/sync")
    assert f"b-{task['id']}" in calendar.items
    # Taken off the calendar from Boost's calendar: back to the Inbox.
    ruth.patch(f"/api/tasks/{task['id']}", json={"when": "inbox", "day": None, "startMinute": None})
    assert store.get("users/ruth/connections/google")["pushPending"] is True
    sync_calendars(store, "ruth", {}, now() + timedelta(minutes=1))
    assert f"b-{task['id']}" not in calendar.items
    kept = ruth.get(f"/api/tasks/{task['id']}").json()
    assert kept["when"] == "inbox" and kept["day"] is None


def test_events_added_in_boost_go_to_google(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    body = {"title": "Demo with Sohan", "day": today, "startMinute": 960, "endMinute": 1020}
    event = ruth.post("/api/events", json=body).json()
    assert store.get("users/ruth/connections/google")["pushPending"] is True
    sync_calendars(store, "ruth", {}, now() + timedelta(minutes=1))
    key = f"b-event:{event['id']}"  # the test calendar names events after what Boost sent
    sent = calendar.items[key]
    assert sent["title"] == "Demo with Sohan"
    # It is Boost's own event, so it never comes back as a second, imported event.
    day = ruth.get("/api/calendar", params={"start": today, "days": 1}).json()["days"][0]
    titles = [b["event"]["title"] for b in day["blocks"] if b.get("event")]
    assert titles.count("Demo with Sohan") == 1

    # Moved an hour later in Google: Boost follows.
    sent.update(start=later(sent["start"]), end=later(sent["end"]))
    assert ruth.post("/api/connections/google/sync").json()["updated"] == 1
    moved = ruth.get(f"/api/events/{event['id']}").json()
    assert moved["start"] == 1020

    # Deleted in Boost: taken out of Google too.
    ruth.delete(f"/api/events/{event['id']}")
    sync_calendars(store, "ruth", {}, now() + timedelta(minutes=2))
    assert key not in calendar.items


def test_event_added_in_boost_and_deleted_in_google_goes(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    body = {"title": "Demo with Sohan", "day": today, "startMinute": 960, "endMinute": 1020}
    event = ruth.post("/api/events", json=body).json()
    ruth.post("/api/connections/google/sync")
    calendar.items.pop(f"b-event:{event['id']}")
    assert ruth.post("/api/connections/google/sync").json()["removed"] == 1
    assert ruth.get(f"/api/events/{event['id']}").status_code == 404
    assert not calendar.items


def test_whole_day_tasks_go_to_google_as_all_day(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    tomorrow = (parse_iso(today + "T12:00:00Z") + timedelta(days=1)).date().isoformat()
    task = ruth.post("/api/tasks", json={"title": "Read the brief", "day": tomorrow, "when": "allDay"}).json()
    assert store.get("users/ruth/connections/google")["pushPending"] is True
    sync_calendars(store, "ruth", {}, now() + timedelta(minutes=1))
    sent = calendar.items[f"b-{task['id']}"]
    assert (sent["start"], sent["end"]) == (
        tomorrow,
        (parse_iso(tomorrow + "T12:00:00Z") + timedelta(days=1)).date().isoformat(),
    )
    # Given a time in Boost: it becomes a timed event.
    ruth.patch(f"/api/tasks/{task['id']}", json={"when": "timed", "startMinute": 600})
    sync_calendars(store, "ruth", {}, now() + timedelta(minutes=2))
    assert "T" in calendar.items[f"b-{task['id']}"]["start"]


def test_a_move_to_a_past_day_in_google_is_not_taken(ruth, client, calendar, store):
    connect(ruth, client)
    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post("/api/tasks", json={"title": "Plan sprint", "day": today, "startMinute": 1380}).json()
    ruth.post("/api/connections/google/sync")
    sent = calendar.items[f"b-{task['id']}"]
    earlier = lambda v: iso(parse_iso(v) - timedelta(days=2))  # noqa: E731
    sent.update(start=earlier(sent["start"]), end=earlier(sent["end"]))
    result = ruth.post("/api/connections/google/sync").json()
    # The task stays where it is, the calendar gets Boost's version back, and nothing breaks.
    assert result.get("error") is None and result["updated"] == 0 and result["sent"] == 1
    assert ruth.get(f"/api/tasks/{task['id']}").json()["day"] == today
    assert store.get("users/ruth/connections/google")["status"] == "connected"
