"""Meetings and events on the student's calendar: from connected calendars, or added in Boost.

Events added in Boost are only events. They show on the calendar and block time in the plan, but
they are not tasks.
"""

import re
from dataclasses import dataclass, field
from datetime import date, timedelta

from ..common.clock import add_days, parse_iso, zone
from ..store import Store

# Web addresses in a description or location, for the event preview.
LINK = re.compile(r"https?://[^\s<>\"'()\[\]{}]+", re.IGNORECASE)

PROVIDER_NAMES = {"google": "Google Calendar", "outlook": "Outlook", "icloud": "iCloud", "boost": "Boost"}


@dataclass
class DayEvent:
    id: str
    title: str
    start: int  # minutes since midnight, local time
    end: int
    all_day: bool
    provider: str
    calendar: str | None = None
    location: str | None = None
    join_url: str | None = None
    icon: str | None = None
    tags: list[str] = field(default_factory=list)
    colour: str | None = None
    steps: list[dict] = field(default_factory=list)
    description: str | None = None
    links: list[str] = field(default_factory=list)
    # Added in Boost by the student, so they can change or delete it. Imported events change at the source.
    editable: bool = False
    day: str | None = None

    def to_doc(self) -> dict:
        return {
            "id": self.id,
            "title": self.title,
            "day": self.day,
            "description": self.description,
            "links": self.links,
            "editable": self.editable,
            "start": self.start,
            "end": self.end,
            "allDay": self.all_day,
            "provider": self.provider,
            "source": PROVIDER_NAMES.get(self.provider, self.provider),
            "calendar": self.calendar,
            "location": self.location,
            "joinUrl": self.join_url,
            "icon": self.icon,
            "tags": self.tags,
            "colour": self.colour,
            "steps": self.steps,
        }


def find_links(*texts: str | None, leave_out: str | None = None) -> list[str]:
    """Web addresses in the given texts, in order, without repeats (at most 8)."""
    found: list[str] = []
    for text in texts:
        for match in LINK.findall(text or ""):
            url = match.rstrip(".,;:!?")
            if url != leave_out and url not in found:
                found.append(url)
    return found[:8]


def _common(doc: dict) -> dict:
    return {
        "id": doc["id"],
        "title": doc.get("title") or "Busy",
        "provider": doc.get("provider", "boost"),
        "calendar": doc.get("calendar"),
        "location": doc.get("location"),
        "join_url": doc.get("joinUrl"),
        "icon": doc.get("icon"),
        "tags": doc.get("tags") or [],
        "colour": doc.get("colour"),
        "steps": doc.get("steps") or [],
        "description": doc.get("description"),
        "links": find_links(doc.get("description"), doc.get("location"), leave_out=doc.get("joinUrl")),
        "editable": bool(doc.get("byStudent")),
    }


def event_out(doc: dict, tz: str | None) -> DayEvent:
    """The whole event, placed on the day it starts (for the preview and after a change)."""
    if doc.get("allDay"):
        return DayEvent(start=0, end=24 * 60, all_day=True, day=doc["start"][:10], **_common(doc))
    begin = parse_iso(doc["start"]).astimezone(zone(tz))
    finish = parse_iso(doc.get("end") or doc["start"]).astimezone(zone(tz))
    start = begin.hour * 60 + begin.minute
    end = start + max(int((finish - begin).total_seconds() // 60), 5)
    return DayEvent(start=start, end=min(end, 24 * 60), all_day=False, day=begin.date().isoformat(), **_common(doc))


def _on_day(doc: dict, day: str, tz: str | None) -> DayEvent | None:
    common = {**_common(doc), "day": day}
    if doc.get("allDay"):
        first = date.fromisoformat(doc["start"][:10])
        last = date.fromisoformat(doc["end"][:10]) if doc.get("end") else first + timedelta(days=1)
        target = date.fromisoformat(day)
        if first <= target < max(last, first + timedelta(days=1)):
            return DayEvent(start=0, end=24 * 60, all_day=True, **common)
        return None
    begin = parse_iso(doc["start"]).astimezone(zone(tz))
    finish = parse_iso(doc.get("end") or doc["start"]).astimezone(zone(tz))
    if begin.date().isoformat() != day:
        return None
    start = begin.hour * 60 + begin.minute
    end = start + max(int((finish - begin).total_seconds() // 60), 5)
    return DayEvent(start=start, end=min(end, 24 * 60), all_day=False, **common)


def events_on(store: Store, uid: str, tz: str | None, day: str) -> list[DayEvent]:
    """Events on one day. Only events starting from a month before reach this far (long all-day
    events), up to the day after (times are stored in UTC, which can be a day ahead)."""
    found = []
    window = [("start", ">=", add_days(day, -31)), ("start", "<", add_days(day, 2))]
    for doc in store.query(f"users/{uid}/events", window):
        try:
            event = _on_day(doc, day, tz)
        except (KeyError, ValueError):
            continue
        if event:
            found.append(event)
    return sorted(found, key=lambda e: (e.start, e.end))
