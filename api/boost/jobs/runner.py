"""Work that happens on its own: reminders, the check-in prompt, tidying old data, calendar updates.

During development this runs inside the API once a minute. When hosted, a scheduler calls
POST /api/jobs/run instead (see JOBS_IN_PROCESS and JOBS_KEY in api/.env).
"""

import logging
import threading
import time
from datetime import datetime, timedelta

from ..account.models import BodyReminders, NotificationSettings, Privacy
from ..captures.service import KEEP_DELETED
from ..common.clock import iso, now, parse_iso, zone
from ..common.clock import today as today_in
from ..common.language import fill, language_of
from ..common.notices import add_notice
from ..config import get_settings
from ..files import storage
from ..store import Store
from ..templates.service import Templates
from ..wellbeing.service import checkin_finished
from . import mail

log = logging.getLogger("boost.jobs")
SYNC_EVERY = timedelta(minutes=15)
RETRY_EVERY = timedelta(hours=1)
_lock = threading.Lock()


def _quiet(settings: NotificationSettings, local: datetime) -> bool:
    if settings.quiet_weekends and local.weekday() >= 5:
        return True
    minute = local.hour * 60 + local.minute
    a = int(settings.quiet_from[:2]) * 60 + int(settings.quiet_from[3:])
    b = int(settings.quiet_to[:2]) * 60 + int(settings.quiet_to[3:])
    return a <= minute < b if a <= b else minute >= a or minute < b


def _before(minutes: int) -> tuple[str, dict]:
    """The reminder line, as a pattern and its values."""
    if minutes == 0:
        return "Reminder you set: at the time itself", {}
    for size, one, many in ((10080, "1 week", "{n} weeks"), (1440, "1 day", "{n} days"), (60, "1 hour", "{n} hours")):
        if minutes % size == 0:
            if minutes == size:
                return f"Reminder you set: {one} before", {}
            return f"Reminder you set: {many} before", {"n": minutes // size}
    return "Reminder you set: {n} minutes before", {"n": minutes}


def _due(name: str, deadline: datetime, local_now: datetime, tz) -> tuple[str, dict]:
    """When a task is due ("Report is due tomorrow"), as a pattern and its values."""
    due = deadline.astimezone(tz)
    if due.date() == local_now.date():
        return "{name} is due today at {time}", {"name": name, "time": due.hour * 60 + due.minute}
    if due.date() == (local_now + timedelta(days=1)).date():
        return "{name} is due tomorrow", {"name": name}
    return "{name} is due {date}", {"name": name, "date": due.date().isoformat()}


def _anchor(task: dict, tz) -> tuple[datetime, bool] | None:
    """What a reminder counts back from: the deadline, or else the start time of a timed task."""
    if task.get("deadline"):
        return parse_iso(task["deadline"]), True
    if task.get("when") == "timed" and task.get("day") and task.get("startMinute") is not None:
        minute = int(task["startMinute"])
        start = datetime.fromisoformat(f"{task['day']}T{minute // 60:02d}:{minute % 60:02d}").replace(tzinfo=tz)
        return start, False
    return None


def deadline_reminders(store: Store, uid: str, profile: dict, moment: datetime) -> int:
    settings = NotificationSettings.model_validate(profile.get("notifications") or {})
    if not settings.deadlines:
        return 0
    tz = zone(profile.get("timeZone"))
    local = moment.astimezone(tz)
    sent = 0
    for task in store.query(f"users/{uid}/tasks"):
        if task.get("status") not in ("todo", "doing") or not task.get("reminders"):
            continue
        found = _anchor(task, tz)
        if found is None:
            continue
        anchor, is_deadline = found
        if anchor < moment - timedelta(minutes=1):
            continue
        for minutes in task.get("reminders") or []:
            remind_at = anchor - timedelta(minutes=int(minutes))
            if not (remind_at <= moment < remind_at + timedelta(hours=6)):
                continue
            stamp = anchor.astimezone(tz).strftime("%Y%m%dT%H%M")
            key = f"due-{task['id']}-{minutes}-{stamp}"
            if store.get(f"users/{uid}/notices/{key}"):
                continue
            name = task.get("title") or "A task"
            start = anchor.astimezone(tz)
            if is_deadline:
                title, values = _due(name, anchor, local, tz)
            elif int(minutes) == 0:
                title, values = "Time to start: {name}", {"name": name}
            else:
                title, values = "{name} starts at {time}", {"name": name, "time": start.hour * 60 + start.minute}
            detail, more = _before(int(minutes))
            values = {**values, **more}
            add_notice(
                store,
                uid,
                "deadline",
                title,
                f"/tasks/{task['id']}",
                detail=detail,
                key=key,
                link_label="Open the task",
                values=values,
            )
            if (settings.email or task.get("emailReminders")) and not _quiet(settings, local):
                language = language_of(profile)
                mail.send(
                    profile.get("email", ""),
                    fill(title, values, language),
                    fill(detail, values, language) + ".",
                    f"/tasks/{task['id']}",
                    language=language,
                )
            sent += 1
    return sent


def checkin_prompt(store: Store, uid: str, profile: dict, moment: datetime) -> bool:
    settings = NotificationSettings.model_validate(profile.get("notifications") or {})
    body = BodyReminders.model_validate(profile.get("bodyReminders") or {})
    local = moment.astimezone(zone(profile.get("timeZone")))
    if not settings.checkin or local.weekday() not in body.days or local.hour < 10:
        return False
    day = local.date().isoformat()
    if checkin_finished(store, uid, day):
        return False
    key = f"checkin-{day}"
    if store.get(f"users/{uid}/notices/{key}"):
        return False
    add_notice(
        store,
        uid,
        "checkin",
        "How is your energy today?",
        "/wellbeing/check-in",
        detail="Daily check-in · about 2 minutes · only you see it",
        key=key,
        link_label="Start check-in",
    )
    return True


def tidy_old_data(store: Store, uid: str, profile: dict, moment: datetime) -> int:
    """Removes what the student asked Boost to keep only for a while (Settings, Privacy)."""
    privacy = Privacy.model_validate(profile.get("privacy") or {})
    removed = 0
    limit = iso(moment - timedelta(days=privacy.transcripts_days))
    for meeting in store.query(f"users/{uid}/meetings"):
        if (meeting.get("paragraphs") or meeting.get("partial")) and meeting.get("createdAt", "") < limit:
            store.update(
                f"users/{uid}/meetings/{meeting['id']}",
                {"paragraphs": [], "partial": None, "resumeFrom": None, "transcriptRemovedAt": iso()},
            )
            removed += 1
    limit = iso(moment - timedelta(days=privacy.captures_days))
    deleted_before = iso(moment - KEEP_DELETED)
    open_tasks = {t["id"] for t in store.query(f"users/{uid}/tasks", [("status", "in", ["todo", "doing"])])}
    for capture in store.query(f"users/{uid}/captures"):
        if capture.get("deletedAt"):
            gone = capture["deletedAt"] < deleted_before
        else:
            # Kept while the task it was added to is still to do.
            gone = capture.get("createdAt", "") < limit and capture.get("taskId") not in open_tasks
        if gone:
            storage.delete(capture.get("fileKey"))
            store.delete(f"users/{uid}/captures/{capture['id']}")
            removed += 1
    limit = iso(moment - timedelta(days=privacy.checkins_days))
    for name in ("checkins", "moods", "maskDays", "conditions"):
        for doc in store.query(f"users/{uid}/{name}"):
            if doc.get("createdAt", "") < limit:
                store.delete(f"users/{uid}/{name}/{doc['id']}")
                removed += 1
    return removed


def sync_calendars(store: Store, uid: str, profile: dict, moment: datetime) -> None:
    from ..connections.service import Connections

    connected = [
        c
        for c in store.query(f"users/{uid}/connections")
        if c.get("status") in ("connected", "error") and c["id"] in ("google", "outlook", "icloud")
    ]
    if not connected:
        return
    service = Connections(store, uid, profile.get("timeZone"))
    for c in connected:
        if c["status"] == "error" and c.get("pushPending") and c.get("errorCode") != "reconnect_needed":
            service.sync(c["id"])  # something new to send: try now rather than in an hour
            continue
        if c["status"] == "error":
            # Try again now and then: the calendar service may have been down. A connection that
            # needs the student to connect again waits for them.
            last = c.get("lastTry")
            if c.get("errorCode") == "reconnect_needed" or (last and parse_iso(last) > moment - RETRY_EVERY):
                continue
            service.sync(c["id"])
            continue
        last = c.get("lastSync")
        # A task with a set time just changed in Boost: send it now rather than at the 15-minute update.
        if c.get("pushPending") or not last or parse_iso(last) < moment - SYNC_EVERY:
            service.sync(c["id"])


def run_all(store: Store, moment: datetime | None = None) -> dict:
    moment = moment or now()
    totals = {"users": 0, "reminders": 0, "checkins": 0, "routines": 0, "removed": 0}
    if not _lock.acquire(blocking=False):
        return totals
    try:
        last_tidy = moment.replace(minute=0, second=0, microsecond=0)
        for profile in store.query("users"):
            uid = profile["id"]
            if profile.get("role") == "mentor":
                continue
            totals["users"] += 1
            try:
                totals["reminders"] += deadline_reminders(store, uid, profile, moment)
                totals["checkins"] += int(checkin_prompt(store, uid, profile, moment))
                totals["routines"] += Templates(store, uid, profile.get("timeZone")).add_due_copies(moment)
                if profile.get("tidiedAt") != last_tidy.isoformat():
                    totals["removed"] += tidy_old_data(store, uid, profile, moment)
                    store.update(f"users/{uid}", {"tidiedAt": last_tidy.isoformat()})
            except Exception:  # one student's problem must not stop everyone else's reminders
                log.exception("A background job failed for one account")
            try:
                # A timer still counting at midnight stops there, with a notice saying so.
                from ..focus.service import close_earlier_days

                tz = profile.get("timeZone")
                close_earlier_days(store, uid, tz, today_in(tz, moment).isoformat())
            except Exception:
                log.exception("Closing yesterday's timers failed for one account")
            # Its own step, so a problem with a reminder or a routine never holds up the calendar.
            try:
                sync_calendars(store, uid, profile, moment)
            except Exception:
                log.exception("Calendar update failed for one account")
    finally:
        _lock.release()
    return totals


def start_in_process(store_factory) -> None:
    settings = get_settings()
    if not settings.jobs_in_process or settings.app_env == "test":
        return

    def loop():
        time.sleep(5)
        while True:
            try:
                run_all(store_factory())
            except Exception:
                log.exception("Background jobs failed")
            time.sleep(60)

    threading.Thread(target=loop, name="boost-jobs", daemon=True).start()
