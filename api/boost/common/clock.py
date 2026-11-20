"""Time helpers. Times are stored as UTC ISO strings; days as "YYYY-MM-DD" in the student's time zone."""

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_TZ = "America/Toronto"


def now() -> datetime:
    return datetime.now(UTC)


def iso(moment: datetime | None = None) -> str:
    return (moment or now()).astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def zone(name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(name or DEFAULT_TZ)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo(DEFAULT_TZ)


def today(tz_name: str | None, at: datetime | None = None) -> date:
    return (at or now()).astimezone(zone(tz_name)).date()


def day_str(d: date) -> str:
    return d.isoformat()


def parse_day(value: str) -> date:
    return date.fromisoformat(value)


def add_days(value: str, days: int) -> str:
    return (parse_day(value) + timedelta(days=days)).isoformat()


def is_valid_zone(name: str) -> bool:
    try:
        ZoneInfo(name)
        return True
    except (ZoneInfoNotFoundError, ValueError):
        return False


def local_iso(day: str, hhmm: str, tz_name: str | None) -> str:
    """A day and a clock time in the student's time zone, as a UTC ISO string."""
    return iso(datetime.fromisoformat(f"{day}T{hhmm}").replace(tzinfo=zone(tz_name)))
