from urllib.parse import parse_qs, urlparse

import pytest

from boost.connections import apple, service
from boost.connections.providers import ExternalEvent


class FakeGoogle:
    """Behaves like Google Calendar without the network."""

    def __init__(self):
        self.calendar: dict[str, dict] = {"m1": {"title": "Team standup"}}
        self.revoked = False

    @staticmethod
    def ready():
        return True

    def auth_url(self, state):
        return f"https://accounts.example/auth?state={state}"

    def exchange(self, code):
        assert code == "good-code"
        return {"access_token": "a1", "refresh_token": "r1", "expires_in": 3600}

    def refresh(self, token):
        return {"access_token": "a2", "expires_in": 3600}

    def account(self, token):
        return "ruth@example.com"

    def events(self, token, start, end):
        day = start.date().isoformat()
        out = []
        for key, ev in self.calendar.items():
            out.append(
                ExternalEvent(
                    id=key,
                    title=ev["title"],
                    start=f"{day}T15:00:00Z",
                    end=f"{day}T15:15:00Z",
                    all_day=False,
                    calendar="Google Calendar",
                    boost_task_id=ev.get("task"),
                )
            )
        return out

    def save_event(self, token, event_id, task_id, title, start, end):
        key = event_id or f"b-{task_id}"
        self.calendar[key] = {"title": title, "task": task_id}
        return key

    def delete_event(self, token, event_id):
        self.calendar.pop(event_id, None)

    def revoke(self, token):
        self.revoked = True


@pytest.fixture
def google(monkeypatch):
    fake = FakeGoogle()
    monkeypatch.setitem(service.OAUTH, "google", fake)
    return fake


def test_overview_without_setup(ruth):
    items = {c["provider"]: c for c in ruth.get("/api/connections").json()}
    assert list(items) == ["google", "outlook", "icloud"]
    assert items["google"]["status"] == "not-set-up"
    assert items["icloud"]["status"] == "off"
    res = ruth.post("/api/connections/google/start")
    assert res.status_code == 400 and res.json()["error"]["code"] == "not_set_up"


def test_only_apple_calendar_connects_with_an_apple_id(ruth):
    login = {"appleId": "ruth@icloud.com", "appPassword": "abcd-efgh-ijkl"}
    assert ruth.post("/api/connections/apple-reminders/apple", json=login).status_code == 404
    assert ruth.put("/api/connections/apple-health", json={"on": True}).status_code in (404, 405)


def test_google_two_way(ruth, client, google, store):
    url = ruth.post("/api/connections/google/start").json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    # The browser comes back without a sign-in token; the state says who it is.
    back = client.get(
        "/api/connections/google/callback", params={"code": "good-code", "state": state}, follow_redirects=False
    )
    assert back.status_code in (302, 307) and "connection=done" in back.headers["location"]

    items = {c["provider"]: c for c in ruth.get("/api/connections").json()}
    assert items["google"]["status"] == "connected" and items["google"]["account"] == "ruth@example.com"
    events = store.query("users/ruth/events")
    assert [e["title"] for e in events] == ["Team standup"]

    today = ruth.get("/api/tasks/summary").json()["today"]
    task = ruth.post(
        "/api/tasks", json={"title": "Write report", "day": today, "startMinute": 600, "minutes": 45}
    ).json()
    result = ruth.post("/api/connections/google/sync").json()
    assert result["sent"] == 1
    assert google.calendar[f"b-{task['id']}"]["title"] == "Write report"
    # Boost's own task is not imported back as a meeting.
    assert [e["title"] for e in store.query("users/ruth/events")] == ["Team standup"]

    ruth.delete(f"/api/tasks/{task['id']}")
    ruth.post("/api/connections/google/sync")
    assert f"b-{task['id']}" not in google.calendar

    assert ruth.delete("/api/connections/google").status_code == 204
    assert store.query("users/ruth/events") == [] and google.revoked


def test_old_or_wrong_state_is_refused(client, google):
    back = client.get(
        "/api/connections/google/callback", params={"code": "good-code", "state": "made-up"}, follow_redirects=False
    )
    assert "connection=failed" in back.headers["location"]


def test_apple_calendar(ruth, monkeypatch, store):
    monkeypatch.setattr(apple, "check", lambda a, p: None)
    monkeypatch.setattr(
        apple,
        "events",
        lambda a, p, s, e: [
            ExternalEvent(
                id="x1", title="Dentist", start="2026-10-30", end="2026-10-31", all_day=True, calendar="iCloud · Home"
            )
        ],
    )
    cal = ruth.post(
        "/api/connections/icloud/apple", json={"appleId": "ruth@icloud.com", "appPassword": "abcd-efgh-ijkl"}
    )
    assert cal.json()["status"] == "connected"
    assert store.query("users/ruth/events")[0]["allDay"] is True
    ruth.post("/api/connections/icloud/sync")  # a second update doesn't add it twice
    assert len(store.query("users/ruth/events")) == 1
    secret = store.get("users/ruth/connections/icloud")["secret"]
    assert "abcd" not in secret  # stored encrypted
