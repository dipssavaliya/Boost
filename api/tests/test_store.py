import pytest

from boost.store.base import AlreadyExists, NeedsIndex
from boost.store.memory import MemoryStore


@pytest.fixture
def docs():
    store = MemoryStore()
    for n, day in enumerate(("2026-10-20", "2026-10-22", "2026-10-21", None)):
        store.set(f"users/a/captures/c{n}", {"day": day, "kind": "text" if n % 2 else "audio"})
    return store


def test_sorting_and_one_row(docs):
    assert [d["day"] for d in docs.query("users/a/captures", order_by="day")] == [
        "2026-10-20",
        "2026-10-21",
        "2026-10-22",
    ]
    earlier = docs.query("users/a/captures", [("day", "<", "2026-10-22")], limit=1, order_by="day", descending=True)
    assert [d["day"] for d in earlier] == ["2026-10-21"]


def test_refuses_what_firestore_needs_a_composite_index_for(docs):
    with pytest.raises(NeedsIndex):
        docs.query("users/a/captures", [("day", ">=", "2026-10-21"), ("kind", "==", "text")])
    with pytest.raises(NeedsIndex):
        docs.query("users/a/captures", [("kind", "==", "text")], order_by="day")
    with pytest.raises(NeedsIndex):
        docs.query("users/a/captures", [("day", ">", "a"), ("minute", "<", 9)])
    # Equality on several fields, or a range sorted by the same field, is fine.
    assert len(docs.query("users/a/captures", [("kind", "==", "text"), ("day", "==", "2026-10-22")])) == 1
    assert len(docs.query("users/a/captures", [("day", ">=", "2026-10-21")], order_by="day")) == 2


def test_create_and_change_only_if_unchanged(docs):
    docs.create("users/a/timers/t1", {"state": "running", "resumedAt": "10:00"})
    with pytest.raises(AlreadyExists):
        docs.create("users/a/timers/t1", {"state": "running"})
    assert docs.update_if("users/a/timers/t1", {"state": "running", "resumedAt": "09:00"}, {"state": "paused"}) is None
    changed = docs.update_if("users/a/timers/t1", {"state": "running", "resumedAt": "10:00"}, {"state": "paused"})
    assert changed["state"] == "paused"
    assert docs.update_if("users/a/timers/missing", {}, {"state": "paused"}) is None
