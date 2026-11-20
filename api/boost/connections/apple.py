"""Apple Calendar through iCloud's CalDAV service.

Apple has no web sign-in for this, so the student makes an app-specific password at
appleid.apple.com and enters it once. It is stored encrypted and only used to read.
"""

import logging
from datetime import UTC, date, datetime

from ..errors import AppError
from .providers import ExternalEvent, plain_text

log = logging.getLogger("boost.connections")
ICLOUD = "https://caldav.icloud.com/"


class AppleError(AppError):
    def __init__(self, message: str):
        super().__init__(400, "apple_connection", message)


def _iso(value) -> tuple[str, bool]:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z"), False
    if isinstance(value, date):
        return value.isoformat(), True
    return str(value), False


def _principal(apple_id: str, password: str):
    try:
        import caldav
        from caldav.lib.error import AuthorizationError
    except ImportError as exc:  # the package is in requirements.txt; this only happens in an old setup
        log.warning("The caldav package is missing. Install api/requirements.txt again.")
        raise AppleError("Apple connections aren't available on this server right now.") from exc
    client = caldav.DAVClient(url=ICLOUD, username=apple_id.strip(), password=password.strip())
    try:
        return client.principal()
    except AuthorizationError as exc:
        raise AppleError(
            "Apple didn't accept that. Check your Apple ID, and use an app-specific password "
            "from appleid.apple.com (not your normal password)."
        ) from exc
    except Exception as exc:
        log.info("iCloud connection failed: %s", type(exc).__name__)
        raise AppleError("We couldn't reach iCloud. Please try again in a minute.") from exc


def check(apple_id: str, password: str) -> None:
    _principal(apple_id, password)


def events(apple_id: str, password: str, start: datetime, end: datetime) -> list[ExternalEvent]:
    out: list[ExternalEvent] = []
    for cal in _principal(apple_id, password).calendars():
        try:
            found = cal.search(start=start, end=end, event=True, expand=True)
        except Exception:  # some iCloud calendars (birthdays, reminders) can't be searched for events
            continue
        name = getattr(cal, "name", None) or "iCloud"
        for item in found:
            for comp in item.icalendar_instance.walk("VEVENT"):
                start_v, all_day = _iso(comp.decoded("dtstart"))
                end_raw = comp.decoded("dtend") if comp.get("dtend") else comp.decoded("dtstart")
                end_v, _ = _iso(end_raw)
                uid = str(comp.get("uid"))
                out.append(
                    ExternalEvent(
                        id=f"{uid}:{start_v}",
                        title=str(comp.get("summary") or "Busy"),
                        start=start_v,
                        end=end_v,
                        all_day=all_day,
                        location=str(comp.get("location")) if comp.get("location") else None,
                        calendar=f"iCloud · {name}",
                        description=plain_text(
                            "\n".join(str(comp.get(k)) for k in ("description", "url") if comp.get(k))
                        ),
                    )
                )
    return out
