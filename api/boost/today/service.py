"""Today's side cards: morning review, a gentle body reminder, the check-in prompt, captures, notices."""

from datetime import datetime, timedelta

from ..account.models import BodyReminders, TodayCards
from ..common.clock import add_days, iso, local_iso, now, parse_iso, zone
from ..common.secret_text import unseal
from ..errors import NotFound
from ..store import Store
from ..tasks.service import Tasks
from ..wellbeing.service import checkin_finished
from .models import BodyCard, CaptureLine, CheckinCard, LogResult, NoticeLine, Review, TodayInfo

# The reminders that can show on Today. Water is left out: Today never asks about water.
ORDER = ("eat", "move", "rest", "bathroom")
JUST_LOGGED = timedelta(minutes=10)


class Today:
    def __init__(self, store: Store, uid: str, profile: dict):
        self.store = store
        self.uid = uid
        self.profile = profile
        self.tz = profile.get("timeZone")
        self.tasks = Tasks(store, uid, self.tz)
        self.day = self.tasks.today

    def _local(self, moment: datetime) -> datetime:
        return moment.astimezone(zone(self.tz))

    def _at(self, hhmm: str, day: str | None = None) -> datetime:
        return parse_iso(local_iso(day or self.day, hhmm, self.tz))

    # ---------- morning review ----------
    def review(self) -> Review:
        from ..focus.service import Focus

        # Moving unfinished tasks happens on the first page of the day; doing it here too means the
        # first review of the day already counts them, whichever page asked first.
        self.tasks.roll_forward()
        profile = self.store.get(f"users/{self.uid}") or self.profile
        yesterday = add_days(self.day, -1)
        done = 0
        # Only tasks finished since yesterday morning are read, not every task ever done.
        for task in self.tasks.done_since(local_iso(yesterday, "00:00", self.tz)):
            if task.status == "done" and self._local(parse_iso(task.done_at)).date().isoformat() == yesterday:
                done += 1
        focus = Focus(self.store, self.uid, self.profile).focus_seconds(yesterday)
        return Review(
            hidden=profile.get("reviewHiddenOn") == self.day,
            yesterday=yesterday,
            yesterday_done=done,
            focus_minutes=round(focus / 60),
            moved_count=int(profile.get("lastMovedCount") or 0) if profile.get("rolledForwardOn") == self.day else 0,
            note=unseal((self.store.get(f"users/{self.uid}/reviews/{yesterday}") or {}).get("tomorrowNote")),
        )

    def hide_review(self, hidden: bool) -> None:
        self.store.update(f"users/{self.uid}", {"reviewHiddenOn": self.day if hidden else None})

    # ---------- body reminders ----------
    def _logs(self, kind: str) -> list[dict]:
        docs = self.store.query(f"users/{self.uid}/bodyLogs", [("day", "==", self.day), ("kind", "==", kind)])
        return sorted(docs, key=lambda d: d.get("at", ""))

    def _focus_running(self) -> bool:
        return any(
            True for _ in self.store.query(f"users/{self.uid}/focusSessions", [("state", "==", "running")], limit=1)
        )

    def _in_meeting(self, minute: int) -> bool:
        from ..planning.events import events_on

        return any(
            e.start <= minute < e.end for e in events_on(self.store, self.uid, self.tz, self.day) if not e.all_day
        )

    def body_card(self) -> BodyCard | None:
        settings = BodyReminders.model_validate(self.profile.get("bodyReminders") or {})
        moment = now()
        local = self._local(moment)
        if local.weekday() not in settings.days:
            return None
        start, end = self._at(settings.active_from), self._at(settings.active_to)
        if not (start <= moment <= end):
            return None
        quiet = settings.quiet_during_focus and (
            self._focus_running() or self._in_meeting(local.hour * 60 + local.minute)
        )
        snoozes = self.profile.get("bodySnooze") or {}
        due: list[tuple[datetime, BodyCard]] = []
        for kind in ORDER:
            rule = getattr(settings, kind)
            if not rule.on:
                continue
            logs = self._logs(kind)
            last = parse_iso(logs[-1]["at"]) if logs else None
            if last and moment - last < JUST_LOGGED:
                if kind == "eat":
                    nxt = next((self._at(t) for t in settings.eat.times if self._at(t) > last), None)
                else:
                    nxt = last + timedelta(minutes=rule.every)
                card = BodyCard(
                    kind=kind,
                    state="logged",
                    logged_at=logs[-1]["at"],
                    log_id=logs[-1]["id"],
                    next_at=iso(nxt) if nxt else None,
                )
                due.append((last, card))
                continue
            snoozed = snoozes.get(kind)
            if snoozed and snoozed.get("day") == self.day and parse_iso(snoozed["until"]) > moment:
                due.append(
                    (parse_iso(snoozed["until"]), BodyCard(kind=kind, state="snoozed", snoozed_until=snoozed["until"]))
                )
                continue
            if kind == "eat":
                times = [self._at(t) for t in settings.eat.times]
                passed = [t for t in times if t <= moment and (last is None or t > last)]
                when = passed[-1] if passed else None
            else:
                when = (last or start) + timedelta(minutes=rule.every)
                when = when if when <= moment else None
            if when and not quiet:
                due.append((when, BodyCard(kind=kind, state="due")))
        if not due:
            return None
        # One card at a time: a fresh "logged" or "snoozed" message first, then the longest waiting.
        for state in ("logged", "snoozed"):
            for _, card in due:
                if card.state == state:
                    return card
        return sorted(due, key=lambda pair: pair[0])[0][1]

    def log_body(self, kind: str) -> LogResult:
        stamp = iso()
        doc = self.store.set(
            f"users/{self.uid}/bodyLogs/{self.store.new_id()}",
            {"kind": kind, "day": self.day, "at": stamp},
        )
        snoozes = dict(self.profile.get("bodySnooze") or {})
        if kind in snoozes:
            snoozes.pop(kind)
            self.store.update(f"users/{self.uid}", {"bodySnooze": snoozes})
        return LogResult(id=doc["id"], kind=kind, at=stamp)

    def undo_log(self, log_id: str) -> None:
        path = f"users/{self.uid}/bodyLogs/{log_id}"
        if self.store.get(path) is None:
            raise NotFound("log")
        self.store.delete(path)

    def snooze(self, kind: str, minutes: int) -> str:
        until = iso(now() + timedelta(minutes=minutes))
        snoozes = dict(self.profile.get("bodySnooze") or {})
        snoozes[kind] = {"day": self.day, "until": until}
        self.store.update(f"users/{self.uid}", {"bodySnooze": snoozes})
        return until

    def unsnooze(self, kind: str) -> None:
        snoozes = dict(self.profile.get("bodySnooze") or {})
        snoozes.pop(kind, None)
        self.store.update(f"users/{self.uid}", {"bodySnooze": snoozes})

    # ---------- everything for the page ----------
    def info(self) -> TodayInfo:
        cards = TodayCards.model_validate(self.profile.get("todayCards") or {})
        checkin_done = checkin_finished(self.store, self.uid, self.day)
        captures = sorted(
            (
                c
                for c in self.store.query(f"users/{self.uid}/captures", [("day", "==", self.day)])
                if not c.get("deletedAt")
            ),
            key=lambda d: d.get("createdAt", ""),
        )
        lines = []
        for c in captures[-5:]:
            note = unseal(c.get("note")) or unseal(c.get("transcript"))
            seconds = int(c.get("durationSec") or 0)
            if c.get("kind") == "screenshot":
                label = f"Screenshot: {note}" if note else "Screenshot"
            elif c.get("kind") == "audio":
                label = f"Voice note · {seconds // 60}:{seconds % 60:02d}"
            elif c.get("kind") == "video":
                label = f"Screen clip · {seconds // 60}:{seconds % 60:02d}"
            else:
                label = note or "Note"
            lines.append(
                CaptureLine(
                    id=c["id"],
                    minute=int(c.get("minute", 0)),
                    kind=c.get("kind", "text"),
                    label=label[:80],
                    note=(note or "")[:80] or None,
                    seconds=seconds if c.get("kind") in ("audio", "video") else None,
                )
            )
        notices = sorted(
            self.store.query(f"users/{self.uid}/notices"), key=lambda d: d.get("createdAt", ""), reverse=True
        )
        unread = [n for n in notices if not n.get("read")]
        shown = (unread or notices)[:3]
        return TodayInfo(
            day=self.day,
            review=self.review(),
            body=self.body_card() if cards.water else None,
            checkin=CheckinCard(show=cards.checkin and not checkin_done, done=checkin_done),
            captures=lines,
            notices=[NoticeLine.model_validate(n) for n in shown],
            unread=len(unread),
            cards=cards.to_doc(),
        )
