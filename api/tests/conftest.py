import os

os.environ.update(
    {
        "APP_ENV": "test",
        "STORE": "memory",
        "USE_EMULATORS": "false",
        "SPEECH_ENGINE": "off",
        "AI_SERVICE": "rules",
        "DATA_KEY": "u4TrS0Eo3Tq8l9lQ1PZcvCZ0Wm3pUqv8nP6p7Wf6l2Y=",
        "UPLOAD_DIR": os.path.join(os.path.dirname(__file__), "_uploads"),
        "FILES_DIR": os.path.join(os.path.dirname(__file__), "_files"),
    }
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from boost.auth import CurrentUser, NotSignedIn, current_user  # noqa: E402
from boost.main import create_app  # noqa: E402
from boost.store import get_store  # noqa: E402
from boost.store.memory import MemoryStore  # noqa: E402

USERS = {
    "ruth": CurrentUser(uid="ruth", email="ruth@example.com", name="Ruth"),
    "priya": CurrentUser(uid="priya", email="priya@example.com", name="Priya"),
    "sam": CurrentUser(uid="sam", email="sam@example.com", name="Sam"),
}


def fake_user(authorization: str | None = None):
    # Tests sign in with "Bearer <name>".
    if not authorization:
        raise NotSignedIn()
    name = authorization.split(" ", 1)[-1]
    if name not in USERS:
        raise NotSignedIn()
    return USERS[name]


class CountingStore(MemoryStore):
    """Counts documents read and written, to check that reading changes nothing and that a screen
    reads only what it needs."""

    def __init__(self) -> None:
        super().__init__()
        self.reads = 0
        self.writes = 0

    def reset_counts(self) -> None:
        self.reads = 0
        self.writes = 0

    def get(self, path):
        doc = super().get(path)
        self.reads += 1
        return doc

    def query(self, collection, where=(), limit=None, order_by=None, descending=False):
        found = super().query(collection, where, limit, order_by, descending)
        self.reads += max(len(found), 1)  # Firestore counts an empty answer as one read
        return found

    def query_group(self, name, where=(), limit=None):
        found = super().query_group(name, where, limit)
        self.reads += max(len(found), 1)
        return found

    def set(self, path, data):
        self.writes += 1
        return super().set(path, data)

    def create(self, path, data):
        self.writes += 1
        return super().create(path, data)

    def update(self, path, changes):
        self.writes += 1
        return super().update(path, changes)

    def update_if(self, path, expected, changes):
        self.writes += 1
        return super().update_if(path, expected, changes)

    def delete(self, path):
        self.writes += 1
        return super().delete(path)


@pytest.fixture
def store():
    return CountingStore()


@pytest.fixture(autouse=True)
def watched_throughout(monkeypatch):
    """Most tests jump the clock by minutes or hours without the check-ins a screen sends every 30
    seconds, so a running timer counts as watched throughout. Tests about watching put the real
    limit back with `real_watching`."""
    from datetime import timedelta

    from boost.focus import timing

    monkeypatch.setattr(timing, "AWAY_AFTER", timedelta(days=2))


@pytest.fixture
def real_watching(monkeypatch):
    from datetime import timedelta

    from boost.focus import timing

    monkeypatch.setattr(timing, "AWAY_AFTER", timedelta(minutes=2))


@pytest.fixture
def app(store):
    application = create_app()
    application.dependency_overrides[get_store] = lambda: store
    from fastapi import Header

    def _user(authorization: str | None = Header(default=None)):
        return fake_user(authorization)

    application.dependency_overrides[current_user] = _user
    return application


@pytest.fixture
def client(app):
    return TestClient(app)


def as_user(client: TestClient, name: str) -> TestClient:
    client.headers.update({"Authorization": f"Bearer {name}"})
    return client


@pytest.fixture
def ruth(client):
    return as_user(client, "ruth")


@pytest.fixture
def clock_at(monkeypatch):
    """Sets "now" for the API: clock_at("2026-10-22T10:02", "America/Toronto")."""
    import sys
    from datetime import datetime
    from zoneinfo import ZoneInfo

    import boost.common.clock as clock

    original = clock.now

    def set_time(local: str, tz: str = "America/Toronto"):
        moment = datetime.fromisoformat(local).replace(tzinfo=ZoneInfo(tz))
        fake = lambda: moment  # noqa: E731
        monkeypatch.setattr(clock, "now", fake)
        # Modules that did "from ..common.clock import now" have their own name for it.
        for name, module in list(sys.modules.items()):
            if name.startswith("boost.") and getattr(module, "now", None) in (original, *seen):
                monkeypatch.setattr(module, "now", fake)
        seen.append(fake)
        return moment

    seen: list = []

    return set_time
