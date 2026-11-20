"""How long a focus timer has counted, and when it stops counting by itself.

Everything here is worked out from a timer document and a moment in time; nothing is saved. Reads
use it to show the timer as it really is. Writes first "settle" the timer with it (save what it
worked out), then make their change.

A running timer counts only while a Boost screen that shows it checks in (about every 30 seconds):

- After the last screen closes (or a page reloads), a short wait: a reload comes back in a few
  seconds, so it never pauses the timer.
- With no check-in for about two minutes (the browser was closed, the computer went to sleep), the
  timer stopped counting at the last check-in: it pauses with the reason "away".
- A timer may run up to ten minutes over its time. After that, ten minutes with nothing done in
  Boost pauses it with the reason "idle".
- A timer never counts past midnight of its own day.
"""

from datetime import datetime, timedelta

from ..common.clock import add_days, iso, parse_iso, zone

CHECK_IN = timedelta(seconds=30)
AWAY_AFTER = timedelta(minutes=2)
LEFT_GRACE = timedelta(seconds=20)
OVERRUN_GRACE = timedelta(minutes=10)
BREAK_OVERRUN = timedelta(minutes=2)
OPEN_STATES = ("running", "paused", "aside")


def _at(value: str | None) -> datetime | None:
    return parse_iso(value) if value else None


def total_seconds(doc: dict) -> float:
    return (int(doc.get("plannedMinutes") or 0) + int(doc.get("extraMinutes") or 0)) * 60


def used_seconds(doc: dict, at: datetime) -> float:
    """Seconds counted up to `at`, taking the timer's state as stored."""
    used = float(doc.get("elapsedSeconds") or 0)
    if doc.get("state") == "running" and doc.get("resumedAt"):
        used += max(0.0, (at - parse_iso(doc["resumedAt"])).total_seconds())
    return used


def run_over_too_long(doc: dict, at: datetime) -> bool:
    """More than the ten-minute grace past its time (open-ended timers never run over)."""
    if doc.get("openEnded"):
        return False
    return used_seconds(doc, at) > total_seconds(doc) + OVERRUN_GRACE.total_seconds()


def day_end(day: str, tz: str | None) -> datetime:
    """Midnight at the end of a day, in the student's time zone."""
    return datetime.fromisoformat(f"{add_days(day, 1)}T00:00").replace(tzinfo=zone(tz))


def last_seen(doc: dict) -> datetime | None:
    seen = [parse_iso(v) for v in (doc.get("seen") or {}).values()]
    return max(seen) if seen else None


def stops_at(doc: dict, at: datetime, tz: str | None) -> tuple[datetime, str] | None:
    """When a running timer stopped counting by itself before `at`, and why. None while it counts."""
    if doc.get("state") != "running" or not doc.get("resumedAt"):
        return None
    resumed = parse_iso(doc["resumedAt"])
    found: list[tuple[datetime, str]] = []

    # Nobody watching. (A timer started before Boost had check-ins has no "seen" at all: it is left
    # to the other rules.)
    seen = last_seen(doc)
    left = _at(doc.get("leftAt"))
    if "seen" in doc:
        if left and (seen is None or left >= seen):
            if at - left > LEFT_GRACE:
                found.append((max(left, resumed), "away"))
        else:
            last = seen or resumed
            if at - last > AWAY_AFTER:
                found.append((max(last, resumed), "away"))

    # Far past its time, with nothing done in Boost for a while.
    if not doc.get("openEnded"):
        to_grace = total_seconds(doc) + OVERRUN_GRACE.total_seconds() - float(doc.get("elapsedSeconds") or 0)
        over = resumed + timedelta(seconds=max(0.0, to_grace))
        active = max(_at(doc.get("activeAt")) or resumed, resumed)
        idle = max(over, active + OVERRUN_GRACE)
        if idle <= at:
            found.append((idle, "idle"))

    # Midnight.
    if doc.get("day"):
        end = day_end(doc["day"], tz)
        if end <= at:
            found.append((end, "midnight"))

    return min(found) if found else None


def settled(doc: dict, at: datetime, tz: str | None) -> dict:
    """The timer as it really is at `at`: a running timer that stopped counting shows as paused."""
    stop = stops_at(doc, at, tz)
    if stop is None:
        return doc
    moment, reason = stop
    return {
        **doc,
        "state": "paused",
        "elapsedSeconds": round(used_seconds(doc, moment), 1),
        "resumedAt": None,
        "pauseReason": reason,
        "pausedAt": iso(moment),
    }


def changes_to_settle(doc: dict, at: datetime, tz: str | None) -> dict | None:
    """The fields to save so the stored timer matches settled(); None if nothing changed."""
    after = settled(doc, at, tz)
    if after is doc:
        return None
    return {k: after[k] for k in ("state", "elapsedSeconds", "resumedAt", "pauseReason", "pausedAt")}


def watched(doc: dict, watcher: str, at: datetime, active_at: str | None = None) -> dict:
    """Fields to save when a screen showing the timer checks in."""
    fresh = {k: v for k, v in (doc.get("seen") or {}).items() if at - parse_iso(v) <= AWAY_AFTER}
    fresh[watcher] = iso(at)
    changes: dict = {"seen": fresh, "leftAt": None}
    activity = _at(active_at)
    if activity:
        before = _at(doc.get("activeAt"))
        changes["activeAt"] = iso(max(min(activity, at), before or activity))
    return changes


def unseen(doc: dict, watcher: str, at: datetime) -> dict:
    """Fields to save when a screen closes or reloads. The timer keeps counting for a short while."""
    fresh = {k: v for k, v in (doc.get("seen") or {}).items() if k != watcher and at - parse_iso(v) <= AWAY_AFTER}
    changes: dict = {"seen": fresh}
    if not fresh:
        changes["leftAt"] = iso(at)
    return changes


def break_over(rest: dict | None, at: datetime) -> bool:
    """A break left running past its time disappears by itself after two minutes."""
    if not rest:
        return False
    end = parse_iso(rest["startedAt"]) + timedelta(minutes=int(rest["minutes"]))
    return at > end + BREAK_OVERRUN


def break_end(rest: dict) -> datetime:
    return parse_iso(rest["startedAt"]) + timedelta(minutes=int(rest["minutes"]))
