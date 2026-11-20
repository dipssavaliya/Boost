"""Calendar and app connections: connect, import events, send scheduled tasks back (two-way), disconnect."""

import hashlib
import json
import logging
import secrets
import threading
import time
from datetime import datetime, timedelta

from ..common.clock import add_days, iso, local_iso, now, parse_iso, today, zone
from ..common.secret_text import seal, unseal
from ..config import get_settings
from ..errors import AppError, BadRequest, NotFound
from ..store import Store
from ..tasks.models import Task, TaskChange
from ..tasks.service import Tasks
from . import apple
from .models import Connection
from .providers import OAUTH, ExternalEvent, ProviderError, TokenRejected

log = logging.getLogger("boost.connections")

INFO = {
    "google": ("Google Calendar", "two-way"),
    "outlook": ("Outlook", "two-way"),
    "icloud": ("Apple Calendar (iCloud)", "import"),
}
DETAIL_OFF = {
    "google": "Two-way: your meetings show in Boost, scheduled tasks show in Google",
    "outlook": "Two-way: your meetings show in Boost, scheduled tasks show in Outlook",
    "icloud": "Import events into Boost",
}
BACK_PAGES = {"settings": "/settings/calendars", "welcome": "/welcome", "calendar": "/calendar"}
PAST_DAYS = 7
FUTURE_DAYS = 30


def event_id(provider: str, external_id: str) -> str:
    return f"{provider}-{hashlib.sha1(external_id.encode()).hexdigest()[:16]}"


class Connections:
    def __init__(self, store: Store, uid: str, time_zone: str | None):
        self.store = store
        self.uid = uid
        self.tz = time_zone

    def _path(self, provider: str) -> str:
        return f"users/{self.uid}/connections/{provider}"

    def _events(self) -> str:
        return f"users/{self.uid}/events"

    # ---------- reading ----------
    def overview(self) -> list[Connection]:
        out = []
        for provider, (name, mode) in INFO.items():
            doc = self.store.get(self._path(provider)) or {}
            if doc.get("status") in ("connected", "error"):
                status = doc["status"]
                detail = "Connected · two-way" if mode == "two-way" else "Connected · importing"
            elif provider in OAUTH and not OAUTH[provider].ready():
                status, detail = "not-set-up", DETAIL_OFF[provider]
            else:
                status, detail = "off", DETAIL_OFF[provider]
            out.append(
                Connection(
                    provider=provider,
                    name=name,
                    status=status,
                    mode=mode,
                    account=doc.get("account"),
                    last_sync=doc.get("lastSync"),
                    error=doc.get("error"),
                    detail=detail,
                )
            )
        return out

    # ---------- connecting ----------
    def start(self, provider: str, back: str = "settings") -> str:
        """Returns the address of the provider's sign-in page."""
        client = OAUTH.get(provider)
        if client is None:
            raise NotFound("connection")
        if not client.ready():
            raise BadRequest(
                "This calendar isn't set up on this Boost server yet. Ask the person who runs Boost to add it.",
                "not_set_up",
            )
        state = secrets.token_urlsafe(24)
        self.store.set(
            f"oauthStates/{state}",
            {
                "uid": self.uid,
                "provider": provider,
                "back": back if back in BACK_PAGES else "settings",
                "createdAt": iso(),
            },
        )
        return client.auth_url(state)

    @staticmethod
    def back_page(store: Store, state: str | None) -> str:
        doc = store.get(f"oauthStates/{state}") if state else None
        return BACK_PAGES[(doc or {}).get("back", "settings")]

    @staticmethod
    def finish(store: Store, provider: str, code: str, state: str) -> str:
        """Handles the provider sending the student back. Returns the uid that connected."""
        doc = store.get(f"oauthStates/{state}")
        store.delete(f"oauthStates/{state}")
        if not doc or doc.get("provider") != provider:
            raise BadRequest("This connection link has expired. Please press Connect again.", "bad_state")
        if parse_iso(doc["createdAt"]) < now() - timedelta(minutes=15):
            raise BadRequest("This connection link has expired. Please press Connect again.", "bad_state")
        client = OAUTH[provider]
        tokens = client.exchange(code)
        access = tokens.get("access_token")
        if not access:
            raise ProviderError("The calendar service didn't finish connecting. Please try again.")
        uid = doc["uid"]
        store.set(
            f"users/{uid}/connections/{provider}",
            {
                "status": "connected",
                "account": client.account(access),
                "tokens": seal(json.dumps(_token_record(tokens))),
                "pushed": {},
                "connectedAt": iso(),
                "lastSync": None,
                "error": None,
            },
        )
        return uid

    def connect_apple(self, provider: str, apple_id: str, password: str) -> Connection:
        if provider != "icloud":
            raise NotFound("connection")
        apple.check(apple_id, password)
        self.store.set(
            self._path(provider),
            {
                "status": "connected",
                "account": apple_id.strip(),
                "secret": seal(json.dumps({"appleId": apple_id.strip(), "password": password.strip()})),
                "connectedAt": iso(),
                "lastSync": None,
                "error": None,
            },
        )
        self.sync(provider)
        return next(c for c in self.overview() if c.provider == provider)

    def disconnect(self, provider: str) -> None:
        doc = self.store.get(self._path(provider))
        if doc is None:
            return
        if provider in OAUTH and doc.get("tokens"):
            try:
                token = self._access_token(provider, doc)
                client = OAUTH[provider]
                for record in (doc.get("pushed") or {}).values():
                    client.delete_event(token, _pushed(record)["id"])
                client.revoke(token)
            except AppError:
                log.info("Could not tidy up %s while disconnecting", provider)
        for event in self.store.query(self._events(), [("provider", "==", provider)]):
            self.store.delete(f"{self._events()}/{event['id']}")
        self.store.delete(self._path(provider))

    # ---------- syncing ----------
    def _access_token(self, provider: str, doc: dict, fresh: bool = False) -> str:
        record = json.loads(unseal(doc.get("tokens")) or "{}")
        if not fresh and record.get("access") and record.get("expiresAt", "") > iso(now() + timedelta(minutes=2)):
            return record["access"]
        if not record.get("refresh"):
            raise ProviderError("The connection needs to be made again. Press Disconnect, then Connect.")
        fresh = OAUTH[provider].refresh(record["refresh"])
        merged = {**record, **_token_record(fresh)}
        if not fresh.get("refresh_token"):
            merged["refresh"] = record["refresh"]
        self.store.update(self._path(provider), {"tokens": seal(json.dumps(merged))})
        return merged["access"]

    def sync_all(self) -> dict:
        totals = {"imported": 0, "sent": 0, "removed": 0, "updated": 0}
        for provider in INFO:
            doc = self.store.get(self._path(provider))
            if doc and doc.get("status") in ("connected", "error"):
                result = self.sync(provider)
                for key in totals:
                    totals[key] += result.get(key, 0)
        return totals

    def sync(self, provider: str) -> dict:
        # One update at a time for each student, so the same task is never sent twice.
        with _user_lock(self.uid):
            return self._sync(provider)

    def _sync(self, provider: str) -> dict:
        doc = self.store.get(self._path(provider))
        if not doc or provider not in INFO:
            raise NotFound("connection")
        if doc.get("pushPending"):
            # Cleared before sending, so a change made while this update runs is sent next time.
            self.store.update(self._path(provider), {"pushPending": False})
        try:
            result = self._sync_oauth(provider, doc) if provider in OAUTH else self._sync_icloud(doc)
            moment = iso()
            self.store.update(
                self._path(provider),
                {"status": "connected", "lastSync": moment, "lastTry": moment, "error": None, "errorCode": None},
            )
            return result
        except AppError as exc:
            self.store.update(
                self._path(provider),
                {"status": "error", "error": exc.message, "errorCode": exc.code, "lastTry": iso()},
            )
            return {"imported": 0, "sent": 0, "removed": 0, "error": exc.message}

    def _window(self) -> tuple[datetime, datetime]:
        first = add_days(today(self.tz).isoformat(), -PAST_DAYS)
        last = add_days(today(self.tz).isoformat(), FUTURE_DAYS)
        return parse_iso(local_iso(first, "00:00", self.tz)), parse_iso(local_iso(last, "23:59", self.tz))

    def _save_events(self, provider: str, found: list[ExternalEvent]) -> tuple[int, int]:
        existing = {e["id"]: e for e in self.store.query(self._events(), [("provider", "==", provider)])}
        seen = set()
        for ev in found:
            if ev.boost_task_id:  # Boost's own tasks, sent there earlier
                continue
            key = event_id(provider, ev.id)
            seen.add(key)
            old = existing.get(key, {})
            fresh = {
                "provider": provider,
                "externalId": ev.id,
                "title": ev.title,
                "start": ev.start,
                "end": ev.end,
                "allDay": ev.all_day,
                "location": ev.location,
                "joinUrl": ev.join_url,
                "calendar": ev.calendar,
                "description": ev.description,
            }
            if old and all(old.get(k) == v for k, v in fresh.items()):
                continue  # nothing changed, so nothing to write
            self.store.set(
                f"{self._events()}/{key}",
                {
                    **fresh,
                    # Personal touches the student added in Boost stay.
                    "icon": old.get("icon"),
                    "tags": old.get("tags", []),
                    "colour": old.get("colour"),
                    "steps": old.get("steps", []),
                    "syncedAt": iso(),
                },
            )
        removed = 0
        for key in existing:
            if key not in seen:
                self.store.delete(f"{self._events()}/{key}")
                removed += 1
        return len(seen), removed

    def _sync_oauth(self, provider: str, doc: dict) -> dict:
        try:
            return self._two_way(provider, doc, self._access_token(provider, doc))
        except TokenRejected:
            # A sign-in can stop working before its end time (a password change, for example). Try a new one once.
            doc = self.store.get(self._path(provider)) or doc
            return self._two_way(provider, doc, self._access_token(provider, doc, fresh=True))

    def _task_times(self, task: Task) -> tuple[str, str]:
        if task.when != "timed":
            return task.day, add_days(task.day, 1)  # a whole day, as calendars write it
        begin = local_iso(task.day, f"{task.start_minute // 60:02d}:{task.start_minute % 60:02d}", self.tz)
        return begin, iso(parse_iso(begin) + timedelta(minutes=task.minutes or 30))

    def _take_change(self, tasks: Tasks, task: Task, ev: ExternalEvent) -> bool:
        """The student moved or renamed Boost's event in their calendar: the task follows.
        Returns False when Boost can't follow (moved to a day that has gone by), so Boost's version goes back."""
        if ev.all_day:
            day = ev.start[:10]
            change = TaskChange(day=day, when=task.when if task.when in ("allDay", "anytime") else "allDay")
        else:
            begin = parse_iso(ev.start).astimezone(zone(self.tz))
            minutes = round((parse_iso(ev.end) - parse_iso(ev.start)).total_seconds() / 60)
            day = begin.date().isoformat()
            change = TaskChange(
                day=day,
                start_minute=begin.hour * 60 + begin.minute,
                minutes=max(5, min(12 * 60, minutes)),
                when="timed",
            )
        if task.status != "done" and day < tasks.today:
            return False
        if ev.title.strip() and ev.title != "Busy":
            change.title = ev.title.strip()[:200]
        try:
            tasks.change(task.id, change)
        except AppError:
            return False
        return True

    def _where_now(self, client, token: str, event_id: str, start: datetime, end: datetime) -> ExternalEvent | None:
        """An event Boost sent that wasn't in the calendar for these weeks. Returns it when the student only
        moved it to another week, or None when they deleted it."""
        ev = client.find_event(token, event_id)
        if ev is None:
            return None
        if ev.all_day:
            inside = start.date().isoformat() <= ev.start and ev.end <= add_days(end.date().isoformat(), 1)
        else:
            inside = start <= parse_iso(ev.start) and parse_iso(ev.end) <= end
        # Still there, at a time these weeks cover, yet not in the calendar: it is in the bin (Outlook keeps
        # deleted events in Deleted Items), so it counts as deleted.
        return None if inside else ev

    def _match(self, client, token: str, record: dict | None, ev: ExternalEvent | None, here: tuple, window):
        """Pairs what Boost sent last time with the event in the calendar now.
        Returns (record, ev, deleted). deleted: the student deleted the event in their calendar and nothing
        changed in Boost since, so Boost deletes it too."""
        if record and not ev:
            ev = self._where_now(client, token, record["id"], *window)
            if ev is None:
                if not record.get("start") or here == (record["title"], record["start"], record["end"]):
                    return record, None, True
                return None, None, False  # changed in Boost after that: it goes to the calendar as a new event
        elif ev and not record:
            # Already in the calendar from an earlier connection: Boost keeps that one instead of adding a second.
            record = {"id": ev.id, "title": ev.title, "start": ev.start, "end": ev.end}
        return record, ev, False

    def _two_way(self, provider: str, doc: dict, token: str) -> dict:
        client = OAUTH[provider]
        start, end = self._window()
        found = client.events(token, start, end)
        imported, removed = self._save_events(provider, found)
        in_calendar = {ev.boost_task_id: ev for ev in found if ev.boost_task_id}

        # Two-way: planned Boost tasks show in the student's calendar, and moving one there moves the task.
        # Deleting one there deletes the task, and deleting it in Boost takes it out of the calendar.
        pushed = {task_id: _pushed(r) for task_id, r in (doc.get("pushed") or {}).items()}
        tasks = Tasks(self.store, self.uid, self.tz)
        first, last = start.date().isoformat(), end.date().isoformat()
        by_id = {t.id: t for t in tasks.all()}
        sent = taken = 0
        try:
            for task in by_id.values():
                if not _planned(task) or not first <= task.day <= last:
                    continue  # tasks outside these weeks are left as they are
                begin, finish = self._task_times(task)
                here = (task.title, begin, finish)
                record, ev, deleted = self._match(
                    client, token, pushed.get(task.id), in_calendar.get(task.id), here, (start, end)
                )
                if deleted:
                    tasks.delete(task.id, tell_calendars=False)
                    pushed.pop(task.id)
                    removed += 1
                    continue
                if record:
                    pushed[task.id] = record
                else:
                    pushed.pop(task.id, None)
                if record and ev and record.get("start"):
                    there = (ev.title, ev.start, ev.end)
                    sent_last = (record["title"], record["start"], record["end"])
                    if there != sent_last and here == sent_last:
                        if self._take_change(tasks, task, ev):
                            pushed[task.id] = {"id": record["id"], "title": ev.title, "start": ev.start, "end": ev.end}
                            taken += 1
                            continue
                    elif here == sent_last:
                        continue  # nothing new on either side
                if task.status == "done":
                    continue  # finished tasks stay in the calendar as they were
                external = client.save_event(token, record["id"] if record else None, task.id, *here)
                pushed[task.id] = {"id": external, "title": task.title, "start": begin, "end": finish}
                sent += 1
            # Events added in Boost go to the calendar the same way, and a move made there comes back.
            own_events = {
                f"{EVENT_KEY}{e['id']}": e
                for e in self.store.query(self._events(), [("provider", "==", "boost")])
                if e.get("start") and e.get("end")
            }
            for key, event in own_events.items():
                if not first <= event["start"][:10] <= last:
                    continue
                here = (event.get("title") or "Event", event["start"], event["end"])
                record, ev, deleted = self._match(
                    client, token, pushed.get(key), in_calendar.get(key), here, (start, end)
                )
                if deleted:
                    self.store.delete(f"{self._events()}/{event['id']}")
                    pushed.pop(key)
                    removed += 1
                    continue
                if record:
                    pushed[key] = record
                else:
                    pushed.pop(key, None)
                if record and ev and record.get("start"):
                    there = (ev.title, ev.start, ev.end)
                    sent_last = (record["title"], record["start"], record["end"])
                    if there != sent_last and here == sent_last:
                        title = ev.title.strip()[:200] if ev.title.strip() and ev.title != "Busy" else here[0]
                        moved = {
                            "title": title,
                            "start": ev.start,
                            "end": ev.end,
                            "allDay": ev.all_day,
                            "updatedAt": iso(),
                        }
                        self.store.update(f"{self._events()}/{event['id']}", moved)
                        pushed[key] = {"id": record["id"], "title": ev.title, "start": ev.start, "end": ev.end}
                        taken += 1
                        continue
                    if here == sent_last:
                        continue
                external = client.save_event(token, record["id"] if record else None, key, *here)
                pushed[key] = {"id": external, "title": here[0], "start": here[1], "end": here[2]}
                sent += 1
            for task_id in list(pushed):
                if task_id in own_events or (task_id in by_id and _planned(by_id[task_id])):
                    continue
                # Deleted, let go of, or no longer at a set time in Boost: take it out of the calendar too.
                if client.delete_event(token, pushed[task_id]["id"]) is not False:
                    pushed.pop(task_id)
        finally:
            self.store.update(self._path(provider), {"pushed": pushed})
        return {"imported": imported, "sent": sent, "removed": removed, "updated": taken}

    def _apple_login(self, doc: dict) -> tuple[str, str]:
        secret = json.loads(unseal(doc.get("secret")) or "{}")
        if not secret.get("appleId"):
            raise apple.AppleError("The connection needs to be made again. Press Disconnect, then Connect.")
        return secret["appleId"], secret["password"]

    def _sync_icloud(self, doc: dict) -> dict:
        start, end = self._window()
        imported, removed = self._save_events("icloud", apple.events(*self._apple_login(doc), start, end))
        return {"imported": imported, "sent": 0, "removed": removed}


_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()
_waiting: set[str] = set()


def _user_lock(uid: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(uid, threading.Lock())


def waiting_to_send(connection: dict) -> bool:
    """Has changes for the student's own calendar, and can still reach it."""
    return (
        connection.get("id") in OAUTH
        and connection.get("status") in ("connected", "error")
        and connection.get("errorCode") != "reconnect_needed"
    )


def send_soon(store: Store, uid: str, tz: str | None) -> None:
    """Sends Boost's changes to Google or Outlook a moment after they are made, so they show there
    straight away. The background run every minute (or the hosted scheduler) is the safety net."""
    if get_settings().app_env == "test":
        return
    with _locks_guard:
        if uid in _waiting:
            return  # an update is already on its way and will carry this change too
        _waiting.add(uid)

    def run() -> None:
        time.sleep(2)  # a few changes in a row go out together
        with _locks_guard:
            _waiting.discard(uid)
        service = Connections(store, uid, tz)
        for c in store.query(f"users/{uid}/connections"):
            if c.get("pushPending") and waiting_to_send(c):
                try:
                    service.sync(c["id"])
                except Exception:
                    log.exception("Sending changes to the calendar failed")

    threading.Thread(target=run, name="boost-calendar-send", daemon=True).start()


# Boost's own events are marked in the calendar with this before their id, so they are never
# confused with tasks or brought back in as someone else's event.
EVENT_KEY = "event:"


def _planned(task: Task) -> bool:
    """Shown in the student's own calendar: a task with a day, at a set time or for the whole day.
    Inbox tasks and Anytime tasks with no day have no place on a calendar."""
    if task.status == "letGo" or not task.day:
        return False
    if task.when == "timed":
        return task.start_minute is not None
    return task.when in ("allDay", "anytime")


def _pushed(record) -> dict:
    """What was last sent for a task. Older connections kept only the event id."""
    return record if isinstance(record, dict) else {"id": record, "title": None, "start": None, "end": None}


def _token_record(tokens: dict) -> dict:
    record = {"access": tokens.get("access_token")}
    if tokens.get("refresh_token"):
        record["refresh"] = tokens["refresh_token"]
    record["expiresAt"] = iso(now() + timedelta(seconds=int(tokens.get("expires_in", 3600))))
    return record
