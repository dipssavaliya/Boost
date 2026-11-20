"""Focus timers: one task at a time, with a heads-up before the next one and a short break after.

A timer counts seconds while it runs and a Boost screen shows it (see timing.py). Pausing stores
what was used so far, so nothing is lost if the browser closes. Reading the state never changes
anything; every change first settles the timers (saves what timing.py worked out).
"""

from contextlib import suppress
from datetime import datetime, timedelta

from ..account.models import FocusSettings
from ..common.clock import iso, now, parse_iso, zone
from ..common.notices import add_notice
from ..errors import BadRequest, NotFound
from ..planning.models import Plan, Reshuffle
from ..planning.service import DEFAULT_MINUTES, Planner
from ..store import Store
from ..store.base import AlreadyExists
from ..tasks.models import StepChange, TaskChange
from ..tasks.service import OPEN, Tasks
from . import timing
from .models import BreakState, FocusState, NextUp, Timer

FREE_TIMER_MINUTES = 25


def timers_path(uid: str) -> str:
    return f"users/{uid}/focusSessions"


def close_earlier_days(store: Store, uid: str, tz: str | None, today: str, docs: list[dict] | None = None) -> int:
    """Timers from earlier days close. One still counting at midnight stops there, with a notice."""
    closed = 0
    if docs is None:
        docs = store.query(timers_path(uid), [("state", "in", list(timing.OPEN_STATES))])
    for doc in docs:
        day = doc.get("day")
        if not day or day >= today:
            continue
        end = timing.day_end(day, tz)
        last = timing.settled(doc, end, tz)
        counting_at_midnight = last.get("pauseReason") == "midnight" and doc.get("state") == "running"
        used = timing.used_seconds(last, end)
        changed = store.update_if(
            f"{timers_path(uid)}/{doc['id']}",
            {"state": doc.get("state"), "resumedAt": doc.get("resumedAt")},
            {
                "state": "finished",
                "outcome": "stopped",
                "elapsedSeconds": round(used, 1),
                "resumedAt": None,
                "pauseReason": last.get("pauseReason") if counting_at_midnight else doc.get("pauseReason"),
                "finishedAt": iso(end) if counting_at_midnight else iso(),
                "touchedAt": iso(),
                "seen": {},
            },
        )
        if changed is None:
            continue
        closed += 1
        if counting_at_midnight:
            add_notice(
                store,
                uid,
                "focus",
                'Your timer for "{title}" stopped at midnight',
                f"/tasks/{doc['taskId']}" if doc.get("taskId") else "/focus",
                detail="{n} minutes were counted.",
                key=f"midnight-{doc['id']}",
                link_label="Open it",
                values={"title": doc.get("title") or "", "n": round(used / 60)},
            )
    return closed


class Focus:
    def __init__(
        self,
        store: Store,
        uid: str,
        profile: dict,
        watcher: str | None = None,
        active_at: str | None = None,
    ):
        self.store = store
        self.uid = uid
        self.profile = profile
        self.tz = profile.get("timeZone")
        self.tasks = Tasks(store, uid, self.tz)
        self.planner = Planner(self.tasks)
        self.settings = FocusSettings.model_validate(profile.get("focus") or {})
        self.today = self.tasks.today
        # The screen that sent this request ("focus:3f9a…"), if it shows the timer.
        self.watcher = watcher
        self.active_at = active_at
        self.moment = now()
        self._plan: Plan | None = None
        self._lists: dict | None = None
        self._docs: list[dict] | None = None

    # ---------- paths and small helpers ----------
    def _timers(self) -> str:
        return timers_path(self.uid)

    def _state_path(self) -> str:
        return f"users/{self.uid}/focusState/now"

    def _state(self) -> dict:
        """Today's focus notes (break, dismissed cards). Reading never writes."""
        doc = self.store.get(self._state_path()) or {}
        if doc.get("day") != self.today:
            return {"day": self.today, "dismissed": None, "rest": None, "notNow": [], "breaks": []}
        return doc

    def _save_state(self, **changes) -> None:
        doc = self.store.get(self._state_path())
        if doc is None or doc.get("day") != self.today:
            self.store.set(self._state_path(), {**self._state(), **changes})
        else:
            self.store.update(self._state_path(), changes)

    def minute_now(self, at: datetime | None = None) -> int:
        local = (at or self.moment).astimezone(zone(self.tz))
        return local.hour * 60 + local.minute

    def _plan_today(self) -> Plan:
        if self._plan is None:
            self._plan = self.planner.plan(self.today)
        return self._plan

    def _list_info(self, list_id: str | None) -> tuple[str | None, str]:
        if self._lists is None:
            self._lists = {x.id: x for x in self.tasks.lists()}
        found = self._lists.get(list_id) if list_id else None
        return (found.name, found.colour) if found else (None, "grey")

    def used_seconds(self, doc: dict, at: datetime | None = None) -> float:
        moment = at or self.moment
        return timing.used_seconds(timing.settled(doc, moment, self.tz), moment)

    def _open_docs(self) -> list[dict]:
        """Today's open timers as they really are now (a timer nobody watched shows as paused)."""
        if self._docs is None:
            found = self.store.query(self._timers(), [("state", "in", list(timing.OPEN_STATES))])
            self._docs = [
                timing.settled(d, self.moment, self.tz) for d in found if (d.get("day") or self.today) >= self.today
            ]
        return self._docs

    def _forget(self) -> None:
        self._docs = None
        self._plan = None

    def _rest_now(self, st: dict) -> dict | None:
        rest = st.get("rest")
        return None if timing.break_over(rest, self.moment) else rest

    # ---------- turning documents into what the screen needs ----------
    def _task_doc(self, task_id: str) -> dict | None:
        return self.store.get(f"users/{self.uid}/tasks/{task_id}")

    def _timer(self, doc: dict) -> Timer | None:
        steps = []
        step_index = 0
        if doc.get("taskId"):
            try:
                task = self.tasks.get(doc["taskId"])
            except NotFound:
                return None
            if task.status not in OPEN:
                return None  # ticked off or let go elsewhere: it closes at the next change
            steps = task.steps
            step_index = next((i for i, s in enumerate(steps) if not s.done), len(steps))
        list_name, colour = self._list_info(doc.get("listId"))
        return Timer.model_validate(
            {
                **doc,
                # The screen adds the time since resumedAt itself, so it can count every second.
                "elapsedSeconds": round(float(doc.get("elapsedSeconds", 0)), 1),
                "steps": [s.to_doc() for s in steps],
                "stepIndex": step_index,
                "stepCount": len(steps),
                "listName": list_name,
                "colour": colour,
                "canExtend": not doc.get("openEnded"),
            }
        )

    def _block_for(self, task_id: str | None):
        if not task_id:
            return None
        return next(
            (b for b in self._plan_today().blocks if b.kind == "task" and b.task and b.task.id == task_id), None
        )

    def _next_from_block(self, b, minute: int) -> NextUp:
        list_name, colour = self._list_info(b.task.list_id if b.task else None)
        return NextUp(
            key=b.key,
            title=b.task.title if b.task else (b.event.title if b.event else b.label or ""),
            start=b.start,
            task_id=b.task.id if b.task else None,
            event=b.kind == "event",
            fixed=b.fixed,
            minutes=b.minutes,
            minutes_away=b.start - minute,
            list_name=list_name if b.task else (b.event.source if b.event else None),
            colour=colour if b.task else "grey",
            step_count=len(b.task.steps) if b.task else 0,
        )

    def next_up(self, current: dict | None) -> NextUp | None:
        """The next task or meeting on today's plan, after the current one (or after now)."""
        minute = self.minute_now()
        block = self._block_for(current.get("taskId")) if current else None
        after = block.end if block else minute
        for b in self._plan_today().blocks:
            if b.kind not in ("task", "event") or b.start < after - 1:
                continue
            if b.task and (b.task.status not in OPEN or (current and b.task.id == current.get("taskId"))):
                continue
            if b.end <= minute:
                continue
            return self._next_from_block(b, minute)
        return None

    def _due(self, docs: list[dict], st: dict) -> NextUp | None:
        """A planned task whose time has come, when nothing else is going on."""
        if self._rest_now(st) or any(d["state"] == "running" for d in docs):
            return None
        minute = self.minute_now()
        skipped = set(st.get("notNow") or [])
        timed = {d.get("taskId") for d in docs if d["state"] != "aside"}
        for b in self._plan_today().blocks:
            if b.kind != "task" or not b.task or not (b.start <= minute < b.end):
                continue
            if b.task.status not in OPEN or b.task.when == "anytime":
                continue
            if b.task.id in skipped or b.task.id in timed:
                continue
            return self._next_from_block(b, minute)
        return None

    # ---------- the state the screens poll (never writes) ----------
    def state(self, change: Reshuffle | None = None) -> FocusState:
        docs = sorted(self._open_docs(), key=lambda d: d.get("touchedAt", ""), reverse=True)
        shown = [(d, t) for d in docs if (t := self._timer(d)) is not None]
        live = [(d, t) for d, t in shown if d["state"] in ("running", "paused")]
        aside = [t for d, t in shown if d["state"] == "aside"]
        running = [(d, t) for d, t in live if d["state"] == "running"]
        current_doc, current = (running or live or [(None, None)])[0]
        others = [t for d, t in live if current_doc is None or d["id"] != current_doc["id"]]
        nxt = self.next_up(current_doc)
        st = self._state()
        heads_up = bool(
            current_doc
            and current_doc["state"] == "running"
            and nxt
            and self.settings.heads_up
            and 0 <= nxt.minutes_away <= self.settings.heads_up
            and st.get("dismissed") != nxt.key
        )
        rest = None
        if r := self._rest_now(st):
            rest = BreakState(
                started_at=r["startedAt"],
                minutes=r["minutes"],
                finished_title=r["finishedTitle"],
                next=self.next_up(None),
            )
        sounds = self.profile.get("sounds") or {}
        body = self.profile.get("bodyReminders") or {}
        timed_ids = {d.get("taskId") for d, _ in shown}
        anytime = [
            {"id": t.id, "title": t.title, "minutes": t.total_minutes}
            for t in self.tasks.open_tasks()
            if t.when == "anytime" and t.id not in timed_ids
        ]
        return FocusState(
            current=current,
            others=others,
            aside=aside,
            next=nxt,
            due=self._due([d for d, _ in shown], st),
            auto_start=self.settings.auto_start,
            heads_up=heads_up,
            floating=self.settings.floating,
            notifications_paused=body.get("quietDuringFocus", True),
            sound_on=sounds.get("timerEnd", "gentle-bell") != "none" and int(sounds.get("volume", 40)) > 0,
            rest=rest,
            change=change,
            anytime=sorted(anytime, key=lambda a: a["title"].lower())[:20],
        )

    # ---------- settling: every change starts here ----------
    def _write_if(self, doc: dict, changes: dict) -> dict | None:
        """Changes a timer only if nobody changed it meanwhile (another window, a late request)."""
        return self.store.update_if(
            f"{self._timers()}/{doc['id']}",
            {"state": doc.get("state"), "resumedAt": doc.get("resumedAt")},
            {**changes, "touchedAt": iso(self.moment)},
        )

    def settle(self) -> None:
        stored = self.store.query(self._timers(), [("state", "in", list(timing.OPEN_STATES))])
        close_earlier_days(self.store, self.uid, self.tz, self.today, stored)
        after: list[dict] = []
        for doc in stored:
            if (doc.get("day") or self.today) < self.today:
                continue
            if self.active_at and doc.get("state") == "running":
                # Activity the screen reports (clicks, typing) counts before deciding it went idle.
                doc = {**doc, "activeAt": max(doc.get("activeAt") or "", min(self.active_at, iso(self.moment)))}
            if doc.get("taskId"):
                task = self._task_doc(doc["taskId"])
                if task is None or task.get("status") in ("done", "letGo"):
                    outcome = "done" if task and task.get("status") == "done" else "stopped"
                    self._close(timing.settled(doc, self.moment, self.tz), outcome, stored=doc)
                    continue
            changes = timing.changes_to_settle(doc, self.moment, self.tz)
            if changes:
                doc = self._write_if(doc, changes) or timing.settled(doc, self.moment, self.tz)
            after.append(doc)
        st = self._state()
        if st.get("rest") and timing.break_over(st["rest"], self.moment):
            self._end_rest(st, timing.break_end(st["rest"]))
        self._plan = None
        self._docs = after

    def _touch(self, active_at: str | None) -> None:
        """The screen that made this change shows the timer: it counts as watching."""
        if not self.watcher:
            return
        for doc in self._open_docs():
            if doc["state"] == "running":
                self._write_if(doc, timing.watched(doc, self.watcher, self.moment, active_at))
        self._forget()

    def _done(self, change: Reshuffle | None = None) -> FocusState:
        # A change made from a screen counts as using Boost.
        self._touch(iso(self.moment))
        return self.state(change)

    def watch(self) -> None:
        """A screen showing the timer checks in (about every 30 seconds)."""
        self.settle()
        self._touch(self.active_at)

    def unseen(self) -> None:
        """A screen showing the timer closes or reloads. Nothing pauses yet: a reload comes right back."""
        if not self.watcher:
            return
        for doc in self.store.query(self._timers(), [("state", "==", "running")]):
            self.store.update_if(
                f"{self._timers()}/{doc['id']}",
                {"state": "running", "resumedAt": doc.get("resumedAt")},
                timing.unseen(doc, self.watcher, self.moment),
            )

    def _close(self, doc: dict, outcome: str, stored: dict | None = None) -> None:
        used = timing.used_seconds(doc, self.moment)
        self.store.update_if(
            f"{self._timers()}/{doc['id']}",
            {"state": (stored or doc).get("state"), "resumedAt": (stored or doc).get("resumedAt")},
            {
                "state": "finished",
                "outcome": outcome,
                "elapsedSeconds": round(used, 1),
                "resumedAt": None,
                "finishedAt": iso(self.moment),
                "touchedAt": iso(self.moment),
                "seen": {},
            },
        )

    # ---------- actions ----------
    def _pause(self, doc: dict, reason: str = "you", state: str = "paused") -> dict | None:
        return self._write_if(
            doc,
            {
                "state": state,
                "elapsedSeconds": round(timing.used_seconds(doc, self.moment), 1),
                "resumedAt": None,
                "pauseReason": reason if state == "paused" else None,
                "pausedAt": iso(self.moment),
                "seen": {},
            },
        )

    def _pause_running(self, reason: str) -> None:
        for doc in self._open_docs():
            if doc["state"] == "running":
                self._pause(doc, reason)
        self._forget()

    def _resume(self, doc: dict) -> dict | None:
        seen = {self.watcher: iso(self.moment)} if self.watcher else {}
        return self._write_if(
            doc,
            {
                "state": "running",
                "resumedAt": iso(self.moment),
                "pauseReason": None,
                "pausedAt": None,
                "seen": seen,
                "leftAt": None,
                "activeAt": iso(self.moment),
            },
        )

    def _timer_id(self, task_id: str | None) -> str:
        """One timer per task per day: the id says which, so two quick clicks can't make two."""
        if not task_id:
            return f"f-{self.today}-{self.store.new_id()[:10]}"
        return f"t-{self.today}-{task_id}-1"

    def _reopen(self, task_id: str) -> bool:
        """Starting a task again later the same day carries on its timer, with the time kept."""
        path = f"{self._timers()}/{self._timer_id(task_id)}"
        doc = self.store.get(path)
        if doc is None or doc.get("state") != "finished":
            return False
        reopened = self.store.update_if(
            path,
            {"state": "finished"},
            {"state": "paused", "outcome": None, "finishedAt": None, "resumedAt": None, "pauseReason": None},
        )
        if reopened:
            self._forget()
            self._resume(self._find(reopened["id"]))
        return True

    def _create(self, task_id: str | None, title: str, minutes: int, how: str) -> dict:
        task = self.tasks.get(task_id) if task_id else None
        started = iso(self.moment)
        doc = {
            "taskId": task_id,
            "title": title,
            "listId": task.list_id if task else None,
            "when": task.when if task else "inbox",
            "startedHow": how,
            "startedAt": started,
            "day": self.today,
            "plannedMinutes": minutes,
            "extraMinutes": 0,
            "elapsedSeconds": 0,
            "resumedAt": started,
            "state": "running",
            "pauseReason": None,
            "pausedAt": None,
            "openEnded": bool(task and task.when == "anytime"),
            "outcome": None,
            "finishedAt": None,
            "touchedAt": started,
            "seen": {self.watcher: started} if self.watcher else {},
            "leftAt": None,
            "activeAt": started,
            "changes": [],
        }
        return self.store.create(f"{self._timers()}/{self._timer_id(task_id)}", doc)

    def _current_doc(self) -> dict:
        docs = [d for d in self._open_docs() if d["state"] in ("running", "paused")]
        running = [d for d in docs if d["state"] == "running"]
        if running:
            return running[0]
        docs.sort(key=lambda d: d.get("touchedAt", ""), reverse=True)
        if not docs:
            raise BadRequest("There's no timer running. Start one from Today or a task.", "no_timer")
        return docs[0]

    def start(self, task_id: str | None, title: str | None, minutes: int | None, how: str = "manual") -> FocusState:
        self.settle()
        if self._state().get("rest"):
            self._end_rest(self._state(), self.moment)
        existing = next((d for d in self._open_docs() if task_id and d.get("taskId") == task_id), None)
        if existing and existing["state"] == "running":
            return self._done()
        self._pause_running("switch")
        if existing:
            existing = next((d for d in self._open_docs() if d["id"] == existing["id"]), existing)
            self._resume(existing)
            return self.state()
        if task_id:
            task = self.tasks.get(task_id)
            if task.status not in OPEN:
                raise BadRequest("This task is already done. Pick another one to focus on.")
            block = self._block_for(task_id)
            length = minutes or (block.minutes if block else None) or task.total_minutes or DEFAULT_MINUTES
            if not self._reopen(task.id):
                # The same Start pressed twice: the first one made the timer.
                with suppress(AlreadyExists):
                    self._create(task.id, task.title, length, how)
            if task.status == "todo":
                self.tasks.change(task.id, TaskChange(status="doing"))
        else:
            if not (title or "").strip():
                raise BadRequest("Please say what you're focusing on.")
            self._create(None, title.strip(), minutes or FREE_TIMER_MINUTES, how)
        self._forget()
        return self.state()

    def auto_start(self, task_id: str) -> FocusState:
        """The website asks for this only while the student is using Boost. Off: nothing starts."""
        self.settle()
        docs = self._open_docs()
        due = self._due(docs, self._state())
        # Something paused on purpose comes first: "Time to start" asks instead.
        paused = any(d["state"] == "paused" and d.get("when") != "anytime" for d in docs)
        if not self.settings.auto_start or paused or due is None or due.task_id != task_id:
            return self._done()
        return self.start(task_id, None, None, how="auto")

    def not_now(self, task_id: str) -> FocusState:
        """ "Not now" on "Time to start": that task isn't offered again today."""
        self.settle()
        skipped = set(self._state().get("notNow") or [])
        self._save_state(notNow=sorted(skipped | {task_id}))
        return self._done()

    def pause(self) -> FocusState:
        self.settle()
        doc = self._current_doc()
        if doc["state"] == "running":
            self._pause(doc, "you")
        self._forget()
        return self.state()

    def resume(self, timer_id: str | None) -> FocusState:
        self.settle()
        target = self._find(timer_id) if timer_id else self._current_doc()
        if target["state"] == "running":
            return self._done()
        self._pause_running("switch")
        target = self._find(target["id"])
        self._resume(target)
        self._forget()
        return self.state()

    def switch(self, timer_id: str) -> FocusState:
        return self.resume(timer_id)

    def set_aside(self) -> FocusState:
        """ "Stop for now": the timer keeps its time and waits, to carry on later today."""
        self.settle()
        doc = self._current_doc()
        self._pause(doc, state="aside")
        self._forget()
        return self.state()

    def _find(self, timer_id: str) -> dict:
        doc = next((d for d in self._open_docs() if d["id"] == timer_id), None)
        if doc is None:
            raise NotFound("timer")
        return doc

    def extend(self, minutes: int) -> FocusState:
        self.settle()
        doc = self._current_doc()
        if doc.get("openEnded"):
            raise BadRequest("This timer has no set end, so there's nothing to extend.")
        # No limit: the website asks first when the extra time would run into the next thing planned.
        record = None
        before_next = self.next_up(doc)
        if doc.get("taskId") and self._block_for(doc["taskId"]):
            _, record = self.planner.extend(self.today, doc["taskId"], minutes)
            self._plan = None
            after_next = self.next_up(doc)
            if before_next and after_next and before_next.task_id and before_next.task_id == after_next.task_id:
                if after_next.start != before_next.start:
                    record.say(
                        'Added {n} minutes. "{title}" moved to {time}.',
                        n=minutes,
                        title=after_next.title,
                        time=after_next.start,
                    )
                else:
                    record.say("Added {n} minutes. Nothing else had to move.", n=minutes)
            else:
                record.say("Added {n} minutes.", n=minutes)
            self.store.update(f"users/{self.uid}/reshuffles/{record.id}", {"message": record.message})
        changes = list(doc.get("changes") or [])
        if record:
            changes.append({"reshuffle": record.id, "minutes": minutes})
        self.store.update(
            f"{self._timers()}/{doc['id']}",
            {
                "extraMinutes": int(doc.get("extraMinutes", 0)) + minutes,
                "changes": changes,
                "activeAt": iso(self.moment),
                "touchedAt": iso(self.moment),
            },
        )
        self._forget()
        return self._done(change=record or Reshuffle.note("Added {n} minutes.", n=minutes))

    def undo(self, reshuffle_id: str) -> FocusState:
        self.settle()
        for doc in self._open_docs():
            changes = list(doc.get("changes") or [])
            match = next((c for c in changes if c.get("reshuffle") == reshuffle_id), None)
            if match:
                changes.remove(match)
                self.store.update(
                    f"{self._timers()}/{doc['id']}",
                    {
                        "extraMinutes": max(0, int(doc.get("extraMinutes", 0)) - int(match.get("minutes", 0))),
                        "changes": changes,
                    },
                )
        self.planner.undo(reshuffle_id)
        self._forget()
        return self._done()

    def move_next(self) -> FocusState:
        self.settle()
        docs = [d for d in self._open_docs() if d["state"] in ("running", "paused")]
        current = next((d for d in docs if d["state"] == "running"), None) or (docs[0] if docs else None)
        nxt = self.next_up(current)
        if nxt is None:
            raise BadRequest("There's nothing planned after this, so you can keep going.")
        if nxt.event or not nxt.task_id:
            raise BadRequest("The next thing is a meeting from your calendar, so Boost can't move it.", "fixed")
        _, record = self.planner.move(self.today, nxt.task_id, "later")
        self._plan = None
        self._save_state(dismissed=nxt.key)
        new_start = next((b.start for b in self._plan_today().blocks if b.task and b.task.id == nxt.task_id), None)
        if new_start is not None:
            record.say('"{title}" moved to {time}.', title=nxt.title, time=new_start)
        else:
            record.say('"{title}" moved later.', title=nxt.title)
        self.store.update(f"users/{self.uid}/reshuffles/{record.id}", {"message": record.message})
        self._forget()
        return self._done(change=record)

    def dismiss_heads_up(self) -> FocusState:
        self.settle()
        current = next((d for d in self._open_docs() if d["state"] == "running"), None)
        nxt = self.next_up(current)
        if nxt:
            self._save_state(dismissed=nxt.key)
        return self._done()

    def next_step(self) -> FocusState:
        self.settle()
        doc = self._current_doc()
        if not doc.get("taskId"):
            return self.finish("done", settled=True)
        task = self.tasks.get(doc["taskId"])
        open_steps = [s for s in task.steps if not s.done]
        if not open_steps:
            return self.finish("done", settled=True)
        self.tasks.change_step(task.id, open_steps[0].id, StepChange(done=True))
        if len(open_steps) == 1:
            return self.finish("done", settled=True)
        self.store.update(f"{self._timers()}/{doc['id']}", {"touchedAt": iso(self.moment)})
        return self._done()

    def finish(self, outcome: str, settled: bool = False) -> FocusState:
        """Stop, answered: "done" (or "early", before its time), or "stopped" without finishing."""
        if not settled:
            self.settle()
        doc = self._current_doc()
        planned_today = bool(doc.get("taskId") and self._block_for(doc["taskId"]))
        nxt_before = self.next_up(doc)
        self._close(doc, outcome)
        if doc.get("taskId") and outcome in ("done", "early"):
            task = self.tasks.get(doc["taskId"])
            if task.status != "done":
                self.tasks.change(task.id, TaskChange(status="done"))
        self._forget()
        # A short break before the next planned task.
        if planned_today and nxt_before and outcome != "stopped":
            minutes = max(self._plan_today().settings.buffer, 3)
            self._start_rest(minutes, doc["title"])
        return self.state()

    # ---------- the break between tasks ----------
    def _rest(self) -> dict:
        rest = self._rest_now(self._state())
        if not rest:
            raise BadRequest("There's no break going on right now.", "no_break")
        return rest

    def _end_rest(self, st: dict, ended: datetime) -> None:
        """The break is over: it stays on today's plan where it really happened."""
        rest = st.get("rest")
        if not rest:
            return
        begin = parse_iso(rest["startedAt"])
        end = min(max(ended, begin), timing.break_end(rest) + timing.BREAK_OVERRUN)
        breaks = list(st.get("breaks") or [])
        if end > begin and begin.astimezone(zone(self.tz)).date().isoformat() == self.today:
            breaks.append(
                {"start": self.minute_now(begin), "end": max(self.minute_now(end), self.minute_now(begin) + 1)}
            )
        self._save_state(rest=None, dismissed=None, breaks=breaks[-30:])

    def break_more(self, minutes: int) -> FocusState:
        self.settle()
        rest = self._rest()
        rest["minutes"] = int(rest["minutes"]) + minutes
        nxt = self.next_up(None)
        record = None
        if nxt and nxt.task_id and not nxt.fixed:
            # Push the next task back by the extra break, so the plan stays honest.
            flowing = [b for b in self._plan_today().blocks if b.kind == "task" and b.task and not b.fixed]
            before = None
            for b in flowing:
                if b.task.id == nxt.task_id:
                    break
                before = b.key
            plan = self.planner.add_break(self.today, minutes, "Break", before)
            self._plan = plan
            record = Reshuffle.note("Your break is {n} minutes longer. Later tasks moved.", n=minutes)
        self._save_state(rest=rest)
        return self._done(change=record)

    def break_move_next(self) -> FocusState:
        self.settle()
        self._rest()
        nxt = self.next_up(None)
        if nxt is None:
            raise BadRequest("There's nothing planned next.")
        if nxt.event or not nxt.task_id:
            raise BadRequest("The next thing is a meeting from your calendar, so Boost can't move it.", "fixed")
        _, record = self.planner.move(self.today, nxt.task_id, "later")
        self._forget()
        return self._done(change=record)

    def break_start_now(self) -> FocusState:
        self.settle()
        self._rest()
        nxt = self.next_up(None)
        self._end_rest(self._state(), self.moment)
        if nxt and nxt.task_id:
            return self.start(nxt.task_id, None, None)
        return self._done()

    def break_end(self, start_next: bool = False) -> FocusState:
        """The break page's countdown reached zero, or the student ended the break.

        The next task starts by itself only right after a break, only from the open break page, and
        only when that setting is on. A break nobody ends disappears by itself (timing.break_over).
        """
        st = self._state()
        rest = self._rest_now(st)
        if start_next and rest and self.moment < timing.break_end(rest) - timedelta(seconds=5):
            return self.state()  # the countdown isn't over yet
        nxt = self.next_up(None) if rest else None
        self.settle()
        if rest:
            self._end_rest(self._state(), self.moment)
        if start_next and rest and rest.get("finishedTitle") and self.settings.auto_next and nxt and nxt.task_id:
            return self.start(nxt.task_id, None, None, how="auto")
        return self._done()

    def quiet_rest(self, minutes: int) -> FocusState:
        """A rest the student chose (from Wellbeing): any running timer pauses until they come back."""
        self.settle()
        self._pause_running("break")
        self._start_rest(minutes, "")
        return self.state()

    def _start_rest(self, minutes: int, finished_title: str) -> None:
        taken = int(self._state().get("restsTaken", 0)) + 1
        self._save_state(
            rest={"startedAt": iso(self.moment), "minutes": minutes, "finishedTitle": finished_title},
            restsTaken=taken,
        )

    def rests_taken(self, day: str) -> int:
        doc = self.store.get(self._state_path()) or {}
        return int(doc.get("restsTaken", 0)) if doc.get("day") == day else 0

    def set_floating(self, on: bool) -> FocusState:
        focus = {**self.settings.to_doc(), "floating": on}
        self.store.update(f"users/{self.uid}", {"focus": focus})
        self.settings = FocusSettings.model_validate(focus)
        self.profile["focus"] = focus
        return self._done()

    # ---------- for Today and Progress ----------
    def focus_seconds(self, day: str) -> int:
        total = 0.0
        for doc in self.store.query(self._timers(), [("day", "==", day)]):
            total += self.used_seconds(doc)
        return int(total)
