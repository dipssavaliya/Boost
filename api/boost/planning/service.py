"""Plan My Day, auto-reshuffle with undo, and the calendar."""

from datetime import timedelta

from ..common.clock import add_days, iso, local_iso, now, parse_iso, zone
from ..errors import BadRequest, Forbidden, NotFound
from ..focus import timing
from ..tasks.models import Task, TaskChange
from ..tasks.service import OPEN, Tasks
from .events import DayEvent, event_out, events_on
from .models import (
    BlockOut,
    Calendar,
    CalendarDay,
    Candidates,
    EventChange,
    EventDetails,
    EventOut,
    Plan,
    PlanIn,
    PlanSettings,
    Reshuffle,
    Workload,
)
from .schedule import Item, Layout, lay_out

DEFAULT_MINUTES = 30
PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}


def hours(minutes: int) -> str:
    h, m = divmod(minutes, 60)
    if h and m:
        return f"{h} h {m} min"
    return f"{h} h" if h else f"{m} min"


def clock(minute: int) -> str:
    h, m = divmod(minute % (24 * 60), 60)
    suffix = "AM" if h < 12 else "PM"
    return f"{(h % 12) or 12}:{m:02d} {suffix}"


def workload_message(layout: Layout, finish: int) -> str:
    if not layout.work_minutes:
        return "Nothing planned yet."
    if layout.level == "comfortable":
        return f"Comfortable: about {hours(layout.free_minutes)} stays free."
    if layout.level == "full":
        return "A full day. It fits, with little time to spare."
    return f"This goes past {clock(finish)}. You could move something to tomorrow."


class Planner:
    def __init__(self, tasks: Tasks, follow_clock: bool = False):
        """`follow_clock`: on screen, today's work not begun yet starts from now, never in the past.
        The focus timer keeps the planned times (follow_clock off) to know when each task was due."""
        self.tasks = tasks
        self.store = tasks.store
        self.uid = tasks.uid
        self.follow_clock = follow_clock
        self._events_cache: dict[str, list[DayEvent]] = {}
        self._timed_ids: set[str] | None = None

    def events(self, day: str) -> list[DayEvent]:
        """Meetings from connected calendars on this day. They never move."""
        if day not in self._events_cache:
            self._events_cache[day] = events_on(self.store, self.uid, self.tasks.tz, day)
        return self._events_cache[day]

    def _event_items(self, day: str) -> list[Item]:
        return [
            Item(f"e-{e.id}", "event", e.end - e.start, label=e.title, fixed_start=e.start)
            for e in self.events(day)
            if not e.all_day
        ]

    def _path(self, day: str) -> str:
        return f"users/{self.uid}/plans/{day}"

    def _doc(self, day: str) -> dict | None:
        return self.store.get(self._path(day))

    def settings(self, day: str) -> PlanSettings:
        doc = self._doc(day)
        if doc:
            return PlanSettings.model_validate(doc.get("settings", {}))
        # Use the student's last settings as the starting point for a new day.
        previous = (self.store.get(f"users/{self.uid}") or {}).get("planDefaults")
        return PlanSettings.model_validate(previous or {})

    # ---------- building ----------
    def _day_tasks(self, day: str) -> list[Task]:
        return [t for t in self.tasks.on_day(day) if t.status != "letGo"]

    @staticmethod
    def _length(task: Task, extra: dict) -> int:
        return max((task.total_minutes or DEFAULT_MINUTES) + int(extra.get(task.id, 0)), 5)

    def _begun(self, task: Task) -> bool:
        if task.status == "done":
            return True
        if self._timed_ids is None:
            docs = self.store.query(f"users/{self.uid}/focusSessions", [("state", "in", list(timing.OPEN_STATES))])
            self._timed_ids = {d["taskId"] for d in docs if d.get("taskId")}
        return task.id in self._timed_ids

    def _items(self, day: str, doc: dict | None, day_tasks: list[Task]) -> list[Item]:
        """Plan items in order, kept in step with the tasks that are on this day."""
        by_id = {t.id: t for t in day_tasks}
        extra = (doc or {}).get("extra", {})
        stored = (doc or {}).get("items", [])
        items: list[Item] = []
        seen: set[str] = set()
        for entry in stored:
            if entry.get("kind") == "break":
                items.append(Item(entry["id"], "break", int(entry.get("minutes", 10)), label=entry.get("label")))
                continue
            task = by_id.get(entry.get("taskId"))
            if task is None or task.when in ("timed", "anytime"):
                continue
            seen.add(task.id)
            items.append(Item(entry["id"], "task", self._length(task, extra), task.id, begun=self._begun(task)))
        # Tasks added to this day since the plan was saved go at the end: moved ones first, then by priority.
        missing = [t for t in day_tasks if t.id not in seen and t.when not in ("timed", "anytime")]
        missing.sort(key=lambda t: (t.moved_from is None, PRIORITY_RANK[t.priority], t.order, t.created_at))
        items += [Item(f"t-{t.id}", "task", self._length(t, extra), t.id, begun=self._begun(t)) for t in missing]
        items += [
            Item(f"t-{t.id}", "task", self._length(t, extra), t.id, fixed_start=t.start_minute)
            for t in day_tasks
            if t.when == "timed" and t.start_minute is not None
        ]
        return items + self._event_items(day)

    def _render(
        self, day: str, settings: PlanSettings, items: list[Item], tasks: dict[str, Task], saved: bool, moved: int = 0
    ) -> Plan:
        layout = lay_out(
            items,
            settings.start,
            settings.finish,
            settings.buffer,
            settings.rest_every,
            settings.rest_minutes,
            now=self._now_minute() if self.follow_clock and day == self.tasks.today else None,
        )
        # "Anytime" tasks have no set time: they're listed after the timeline but still count as work.
        anytime = Tasks._sort([t for t in tasks.values() if t.when == "anytime"])
        anytime_minutes = sum(t.total_minutes or DEFAULT_MINUTES for t in anytime if t.status in OPEN)
        layout.work_minutes += anytime_minutes
        layout.free_minutes = max(layout.free_minutes - anytime_minutes, 0)
        if layout.window_minutes:
            share = (layout.work_minutes + layout.break_minutes) / layout.window_minutes
            layout.level = "comfortable" if share <= 0.75 else ("full" if share <= 1.0 else "too_much")
        events = {f"e-{e.id}": e for e in self.events(day)}
        blocks = [
            BlockOut(
                key=b.key,
                kind=b.kind,
                start=b.start,
                end=b.end,
                minutes=b.minutes,
                fixed=b.fixed,
                after_finish=b.after_finish,
                label=b.label,
                task=tasks.get(b.task_id) if b.task_id else None,
                event=EventOut.model_validate(events[b.key].to_doc()) if b.key in events else None,
            )
            for b in layout.blocks
        ]
        workload = Workload(
            work_minutes=layout.work_minutes,
            break_minutes=layout.break_minutes,
            window_minutes=layout.window_minutes,
            free_minutes=layout.free_minutes,
            level=layout.level,
            ends_at=layout.ends_at,
            message=workload_message(layout, settings.finish),
        )
        return Plan(
            day=day,
            today=self.tasks.today,
            is_today=day == self.tasks.today,
            settings=settings,
            blocks=blocks,
            anytime=anytime,
            workload=workload,
            saved=saved,
            moved_count=moved,
            all_day_events=[EventOut.model_validate(e.to_doc()) for e in self.events(day) if e.all_day],
        )

    def _now_minute(self) -> int:
        """Minutes since midnight now, rounded up to the next 5, so a task never starts in the past."""
        local = now().astimezone(zone(self.tasks.tz))
        minute = local.hour * 60 + local.minute + (1 if local.second else 0)
        return min(-(-minute // 5) * 5, 24 * 60)

    def _anytime_without_day(self) -> list[Task]:
        """Anytime tasks with no day belong to every Today until they're done (finished today still shows)."""
        today = self.tasks.today
        found = {t.id: t for t in self.tasks.open_tasks() if t.when == "anytime" and not t.day}
        for t in self.tasks.done_since(local_iso(today, "00:00", self.tasks.tz)):
            if t.when == "anytime" and not t.day and t.done_at and self._local_day(t.done_at) == today:
                found[t.id] = t
        return list(found.values())

    def _local_day(self, iso_text: str) -> str:
        return parse_iso(iso_text).astimezone(zone(self.tasks.tz)).date().isoformat()

    def plan(self, day: str) -> Plan:
        moved = self.tasks.roll_forward() if day == self.tasks.today else 0
        if day == self.tasks.today and not moved:
            moved = (self.store.get(f"users/{self.uid}") or {}).get("lastMovedCount", 0)
        doc = self._doc(day)
        day_tasks = self._day_tasks(day)
        items = self._items(day, doc, day_tasks)
        tasks = {t.id: t for t in day_tasks}
        if day == self.tasks.today:
            tasks.update({t.id: t for t in self._anytime_without_day()})
            if self.follow_clock:
                items = self._as_it_went(items, tasks)
        return self._render(day, self.settings(day), items, tasks, bool(doc), moved)

    def _minute_of(self, iso_text: str) -> int:
        local = parse_iso(iso_text).astimezone(zone(self.tasks.tz))
        if local.date().isoformat() != self.tasks.today:
            return 0 if local.date().isoformat() < self.tasks.today else 24 * 60
        return local.hour * 60 + local.minute

    def _as_it_went(self, items: list[Item], tasks: dict[str, Task]) -> list[Item]:
        """Today on screen follows the clock: worked time, the running timer and breaks stay where
        they happened; work not begun yet flows from now. A timer running over pushes what's next."""
        moment = now()
        local = moment.astimezone(zone(self.tasks.tz))
        exact = local.hour * 60 + local.minute + local.second / 60
        timers: dict[str, list[dict]] = {}
        for doc in self.store.query(f"users/{self.uid}/focusSessions", [("day", "==", self.tasks.today)]):
            if doc.get("taskId"):
                timers.setdefault(doc["taskId"], []).append(timing.settled(doc, moment, self.tasks.tz))
        out: list[Item] = []
        for item in items:
            task = tasks.get(item.task_id) if item.task_id else None
            if item.kind != "task" or task is None:
                out.append(item)
                continue
            mine = timers.get(task.id, [])
            started = min((self._minute_of(d["startedAt"]) for d in mine), default=None)
            running = next((d for d in mine if d["state"] == "running"), None)
            open_timer = next((d for d in mine if d["state"] in ("paused", "aside")), None)
            if running and started is not None:
                left = max(timing.total_seconds(running) - timing.used_seconds(running, moment), 0) / 60
                end = max(exact + left, self._now_minute())
                out.append(self._placed(item, started, end))
            elif task.status == "done" and started is not None:
                ends = [self._minute_of(d["finishedAt"]) for d in mine if d.get("finishedAt")]
                end = max(ends, default=None) or (self._minute_of(task.done_at) if task.done_at else started + 5)
                out.append(self._placed(item, started, end))
            elif task.status == "done" and task.done_at and self._local_day(task.done_at) == self.tasks.today:
                end = self._minute_of(task.done_at)
                out.append(self._placed(item, max(end - item.minutes, 0), end))
            elif task.status == "done":
                out.append(item)
            elif open_timer:
                # Paused or set aside: the part still to do flows from now.
                left = max(timing.total_seconds(open_timer) - timing.used_seconds(open_timer, moment), 0) / 60
                out.append(Item(item.key, "task", max(round(left), 5), item.task_id, label=item.label, begun=False))
            elif item.fixed_start is None:
                out.append(Item(item.key, "task", item.minutes, item.task_id, label=item.label, begun=False))
            else:
                out.append(item)
        # Breaks taken today, and the one going on now.
        state = self.store.get(f"users/{self.uid}/focusState/now") or {}
        if state.get("day") == self.tasks.today:
            for n, b in enumerate(state.get("breaks") or []):
                out.append(
                    Item(
                        f"took-{n}",
                        "rest",
                        max(b["end"] - b["start"], 1),
                        label="Break",
                        fixed_start=b["start"],
                        actual=True,
                    )
                )
            rest = state.get("rest")
            if rest and not timing.break_over(rest, moment):
                begin = self._minute_of(rest["startedAt"])
                end = max(self._minute_of(timing.break_end(rest).isoformat()), begin + 1)
                out.append(Item("took-now", "rest", end - begin, label="Break", fixed_start=begin, actual=True))
        return out

    @staticmethod
    def _placed(item: Item, start: float, end: float) -> Item:
        begin = int(start)
        return Item(
            item.key,
            "task",
            max(int(-(-end // 1)) - begin, 5),
            item.task_id,
            label=item.label,
            fixed_start=begin,
            begun=True,
            actual=True,
        )

    def preview(self, day: str, data: PlanIn) -> Plan:
        chosen = self._as_picked(day, self._chosen(data.task_ids), data)
        settings = PlanSettings.model_validate(data.model_dump())
        # A task with a set time that was unticked comes off the day; finished ones stay where they were.
        timed = [
            t
            for t in self._day_tasks(day)
            if t.when == "timed" and t.id not in {c.id for c in chosen} and t.status not in OPEN
        ]
        extra = (self._doc(day) or {}).get("extra", {})
        items = [
            Item(
                f"t-{t.id}",
                "task",
                self._length(t, extra),
                t.id,
                fixed_start=t.start_minute if t.when == "timed" and t.day == day else None,
            )
            for t in chosen
            if t.when != "anytime"
        ]
        items += [Item(f"t-{t.id}", "task", self._length(t, extra), t.id, fixed_start=t.start_minute) for t in timed]
        items += self._event_items(day)
        all_tasks = {t.id: t for t in chosen + timed}
        return self._render(day, settings, items, all_tasks, saved=False)

    @staticmethod
    def _as_picked(day: str, chosen: list[Task], data: PlanIn) -> list[Task]:
        """Chosen tasks as they will be with the day and time picked for them. A task given another day is
        left out: it goes on that day, not this one."""
        places = {p.task_id: p for p in data.placements}
        found = []
        for task in chosen:
            place = places.get(task.id)
            if place is not None:
                when = "timed" if place.start_minute is not None else "allDay"
                task = task.model_copy(update={"day": place.day, "start_minute": place.start_minute, "when": when})
            if task.day == day or place is None:
                found.append(task)
        return found

    def _chosen(self, ids: list[str]) -> list[Task]:
        found = []
        for task_id in ids:
            try:
                found.append(self.tasks.get(task_id))
            except NotFound as err:
                raise BadRequest("Some of those tasks couldn't be found. Please refresh and try again.") from err
        return found

    def use(self, day: str, data: PlanIn) -> Plan:
        """Saves the plan: chosen tasks go on this day in this order. Unfinished tasks taken off this day,
        set times included, go to the day picked for them or back to the Inbox, so they leave this day's
        calendar too."""
        chosen = self._chosen(data.task_ids)
        chosen_ids = {t.id for t in chosen}
        moves = {m.task_id: m for m in data.moves if m.task_id not in chosen_ids}
        places = {p.task_id: p for p in data.placements if p.task_id in chosen_ids}
        for move in moves.values():
            if move.day == day:
                raise BadRequest("Pick a different day, or tick the task to keep it on this one.", "same_day")
        for picked in [*moves.values(), *places.values()]:
            if picked.day < self.tasks.today:
                raise BadRequest("That day has already passed. Pick today or a later day.", "past_day")
            self.tasks.refuse_past("timed", picked.day, picked.start_minute)
        for task in self._day_tasks(day):
            if task.id in chosen_ids or task.status not in OPEN:
                continue
            move = moves.get(task.id)
            if move is None:
                self.tasks.change(task.id, TaskChange(when="inbox"))
            elif move.start_minute is not None:
                self.tasks.change(task.id, TaskChange(day=move.day, start_minute=move.start_minute, when="timed"))
            else:
                when = "anytime" if task.when == "anytime" else "allDay"
                self.tasks.change(task.id, TaskChange(day=move.day, start_minute=None, when=when))
        for task in chosen:
            place = places.get(task.id)
            if place is not None:
                # The day and time picked for it, so the calendar shows it there.
                when = "timed" if place.start_minute is not None else "allDay"
                self.tasks.change(task.id, TaskChange(day=place.day, start_minute=place.start_minute, when=when))
            elif task.day != day:
                when = task.when if task.when in ("anytime", "allDay") else "allDay"
                if task.when == "timed":
                    when = "allDay"
                self.tasks.change(task.id, TaskChange(day=day, when=when))
        settings = PlanSettings.model_validate(data.model_dump())
        # A task given another day is not in this day's plan; one with a set time here keeps that time.
        on_day = [t for t in self._chosen(data.task_ids) if t.day == day]
        items = [{"id": f"t-{t.id}", "kind": "task", "taskId": t.id} for t in on_day if t.when != "timed"]
        doc = self._doc(day) or {}
        self.store.set(
            self._path(day),
            {"settings": settings.to_doc(), "items": items, "extra": doc.get("extra", {}), "updatedAt": iso()},
        )
        self.store.update(f"users/{self.uid}", {"planDefaults": settings.to_doc()})
        return self.plan(day)

    def _save_items(self, day: str, items: list[Item], extra: dict | None = None) -> None:
        doc = self._doc(day) or {"settings": self.settings(day).to_doc()}
        doc["items"] = [
            {"id": i.key, "kind": i.kind, "taskId": i.task_id, "minutes": i.minutes, "label": i.label}
            for i in items
            if i.fixed_start is None
        ]
        if extra is not None:
            doc["extra"] = extra
        doc["updatedAt"] = iso()
        self.store.set(self._path(day), doc)

    def _current_items(self, day: str) -> tuple[dict | None, list[Item]]:
        doc = self._doc(day)
        return doc, self._items(day, doc, self._day_tasks(day))

    def add_break(self, day: str, minutes: int, label: str, after: str | None = None) -> Plan:
        _, items = self._current_items(day)
        new = Item(f"b-{self.store.new_id()[:8]}", "break", minutes, label=label.strip() or "Break")
        flowing = [i for i in items if i.fixed_start is None]
        position = next((n + 1 for n, i in enumerate(flowing) if i.key == after), len(flowing))
        flowing.insert(position, new)
        self._save_items(day, flowing)
        return self.plan(day)

    def remove_break(self, day: str, key: str) -> Plan:
        _, items = self._current_items(day)
        if not any(i.key == key and i.kind == "break" for i in items):
            raise NotFound("break")
        self._save_items(day, [i for i in items if i.key != key])
        return self.plan(day)

    def order(self, day: str, keys: list[str]) -> Plan:
        _, items = self._current_items(day)
        flowing = {i.key: i for i in items if i.fixed_start is None}
        if set(keys) != set(flowing):
            raise BadRequest("The plan changed while you were editing it. Please refresh and try again.")
        self._save_items(day, [flowing[k] for k in keys])
        return self.plan(day)

    # ---------- auto-reshuffle with undo ----------
    def _snapshot(self, day: str, task_ids: list[str], template: str, **values: str | int) -> Reshuffle:
        tasks = []
        for task_id in task_ids:
            t = self.tasks.get(task_id)
            tasks.append(
                {"id": t.id, "day": t.day, "when": t.when, "startMinute": t.start_minute, "movedFrom": t.moved_from}
            )
        rid = self.store.new_id()
        note = Reshuffle.note(template, rid, **values)
        plan = self._doc(day) or {}
        extra = plan.get("extra", {})
        record = {
            "day": day,
            "order": [i.get("id") for i in plan.get("items", [])],
            "extra": {task_id: extra.get(task_id) for task_id in task_ids},
            "hadPlan": bool(plan),
            "tasks": tasks,
            "message": note.message,
            "createdAt": iso(),
        }
        self.store.set(f"users/{self.uid}/reshuffles/{rid}", record)
        return note

    def extend(self, day: str, task_id: str, minutes: int) -> tuple[Plan, Reshuffle]:
        task = self.tasks.get(task_id)
        if task.day != day:
            raise BadRequest("That task isn't on this day's plan.")
        before = self.plan(day)
        was = next((b.minutes for b in before.blocks if b.task and b.task.id == task_id), task.total_minutes or 0)
        record = self._snapshot(
            day, [task_id], 'You added {n} minutes to "{title}". Later tasks moved.', n=minutes, title=task.title
        )
        doc, items = self._current_items(day)
        extra = dict((doc or {}).get("extra", {}))
        extra[task_id] = int(extra.get(task_id, 0)) + minutes
        self._save_items(day, items, extra)
        after = self.plan(day)
        shifted = self._shifted(before, after, task_id)
        if not shifted:
            record.say('You added {n} minutes to "{title}". Nothing else had to move.', n=minutes, title=task.title)
        summary = {"kind": "extend", "title": task.title, "minutes": minutes, "was": was, "moved": shifted}
        self.store.update(f"users/{self.uid}/reshuffles/{record.id}", {"message": record.message, "summary": summary})
        return after, record

    @staticmethod
    def _shifted(before: Plan, after: Plan, changed: str) -> int:
        start_of = {b.key: b.start for b in before.blocks if b.kind == "task"}
        return sum(
            1
            for b in after.blocks
            if b.kind == "task" and b.task and b.task.id != changed and start_of.get(b.key) not in (None, b.start)
        )

    def move(self, day: str, task_id: str, to: str) -> tuple[Plan, Reshuffle]:
        task = self.tasks.get(task_id)
        if task.day != day:
            raise BadRequest("That task isn't on this day's plan.")
        if to == "tomorrow":
            record = self._snapshot(
                day, [task_id], '"{title}" moved to tomorrow. Your plan has been updated.', title=task.title
            )
            self._note(record, "tomorrow", task.title)
            self.tasks.change(task_id, TaskChange(day=add_days(day, 1)))
            return self.plan(day), record
        record = self._snapshot(day, [task_id], '"{title}" moved later in your day.', title=task.title)
        self._note(record, "later", task.title)
        if task.when == "timed":
            plan = self.plan(day)
            ends = max((b.end for b in plan.blocks if b.kind == "task" and b.task and b.task.id != task_id), default=0)
            new_start = min(max(ends + plan.settings.buffer, (task.start_minute or 0) + 15), 24 * 60 - 15)
            self.tasks.change(task_id, TaskChange(start_minute=new_start))
        else:
            _, items = self._current_items(day)
            flowing = [i for i in items if i.fixed_start is None]
            mover = next((i for i in flowing if i.task_id == task_id), None)
            if mover:
                flowing.remove(mover)
                flowing.append(mover)
                self._save_items(day, flowing)
        return self.plan(day), record

    def _note(self, record: Reshuffle, kind: str, title: str) -> None:
        self.store.update(f"users/{self.uid}/reshuffles/{record.id}", {"summary": {"kind": kind, "title": title}})

    def latest_note(self, within_minutes: int = 180) -> dict | None:
        """The newest change Boost made by itself that the student hasn't closed yet."""
        limit = iso(now() - timedelta(minutes=within_minutes))
        docs = [
            d
            for d in self.store.query(f"users/{self.uid}/reshuffles")
            if d.get("summary") and not d.get("dismissed") and d.get("createdAt", "") >= limit
        ]
        if not docs:
            return None
        doc = max(docs, key=lambda d: d.get("createdAt", ""))
        return {"id": doc["id"], "createdAt": doc["createdAt"], **doc["summary"]}

    def dismiss(self, reshuffle_id: str) -> None:
        path = f"users/{self.uid}/reshuffles/{reshuffle_id}"
        if self.store.get(path) is None:
            raise NotFound("change")
        self.store.update(path, {"dismissed": True})

    def undo(self, reshuffle_id: str) -> Plan:
        path = f"users/{self.uid}/reshuffles/{reshuffle_id}"
        record = self.store.get(path)
        if record is None:
            raise NotFound("change to undo")
        day = record["day"]
        if "order" in record:
            self._undo_plan(day, record)
        elif record.get("plan"):
            self.store.set(self._path(day), record["plan"])
        else:
            self.store.delete(self._path(day))
        for saved in record.get("tasks", []):
            if self.store.get(f"users/{self.uid}/tasks/{saved['id']}"):
                self.store.update(
                    f"users/{self.uid}/tasks/{saved['id']}",
                    {k: saved[k] for k in ("day", "when", "startMinute", "movedFrom")},
                )
        self.store.delete(path)
        return self.plan(day)

    def _undo_plan(self, day: str, record: dict) -> None:
        """Puts back the moved task's extra minutes and its place in the queue. Anything else
        changed since (a break added, another task's time) stays as it is now."""
        doc = self._doc(day)
        if doc is None:
            return
        extra = dict(doc.get("extra", {}))
        for task_id, minutes in (record.get("extra") or {}).items():
            if minutes is None:
                extra.pop(task_id, None)
            else:
                extra[task_id] = minutes
        before = {key: n for n, key in enumerate(record.get("order") or [])}
        moved = {t["id"] for t in record.get("tasks", [])}
        items = list(doc.get("items", []))
        # The moved task goes back between the same neighbours; the others keep today's order.
        for entry in [i for i in items if i.get("taskId") in moved and i.get("id") in before]:
            items.remove(entry)
            place = before[entry["id"]]
            at = next((n for n, i in enumerate(items) if before.get(i.get("id"), -1) > place), len(items))
            items.insert(at, entry)
        self.store.update(self._path(day), {"extra": extra, "items": items, "updatedAt": iso()})

    # ---------- Plan My Day choices ----------
    def candidates(self, day: str) -> Candidates:
        self.tasks.roll_forward()
        open_tasks = self.tasks.open_tasks()
        on_day = [t for t in open_tasks if t.day == day]
        moved = [t for t in on_day if t.moved_from]
        planned = [t for t in on_day if not t.moved_from]
        soon_limit = add_days(day, 7)
        due_soon = sorted(
            (
                t
                for t in open_tasks
                if t.deadline and not t.day and parse_iso(t.deadline).date().isoformat() <= soon_limit
            ),
            key=lambda t: t.deadline or "",
        )
        due_ids = {t.id for t in due_soon}
        flexible = [
            t for t in open_tasks if (t.when == "inbox" or (t.when == "anytime" and not t.day)) and t.id not in due_ids
        ]
        return Candidates(
            day=day,
            moved=Tasks._sort(moved),
            planned=Tasks._sort(planned),
            due_soon=due_soon,
            inbox_and_anytime=Tasks._sort(flexible),
            settings=self.settings(day),
        )

    # ---------- events: added in Boost, or touches on imported ones ----------
    def _event_doc(self, event_id: str) -> tuple[str, dict]:
        path = f"users/{self.uid}/events/{event_id}"
        doc = self.store.get(path)
        if doc is None:
            raise NotFound("event")
        return path, doc

    def _event_times(self, details: EventDetails) -> dict:
        if details.all_day:
            return {"allDay": True, "start": details.day, "end": add_days(details.day, 1)}
        start, end = details.start_minute or 0, details.end_minute or 0
        begin = local_iso(details.day, f"{start // 60:02d}:{start % 60:02d}", self.tasks.tz)
        if end >= 24 * 60:
            finish = local_iso(add_days(details.day, 1), "00:00", self.tasks.tz)
        else:
            finish = local_iso(details.day, f"{end // 60:02d}:{end % 60:02d}", self.tasks.tz)
        return {"allDay": False, "start": begin, "end": finish}

    def _out(self, doc: dict) -> EventOut:
        return EventOut.model_validate(event_out(doc, self.tasks.tz).to_doc())

    def get_event(self, event_id: str) -> EventOut:
        return self._out(self._event_doc(event_id)[1])

    def add_event(self, details: EventDetails) -> EventOut:
        """An event on the calendar only: it blocks time in the plan, but it is not a task."""
        event_id = f"boost-{self.store.new_id()}"
        doc = self.store.set(
            f"users/{self.uid}/events/{event_id}",
            {
                "provider": "boost",
                "byStudent": True,
                "calendar": "Boost",
                "title": details.title,
                **self._event_times(details),
                "description": details.description,
                "location": details.location,
                "joinUrl": details.link,
                "icon": None,
                "tags": [],
                "colour": None,
                "steps": [],
                "createdAt": iso(),
                "updatedAt": iso(),
            },
        )
        self._events_cache.clear()
        self.tasks.calendar_soon()
        return self._out(doc)

    def delete_event(self, event_id: str) -> None:
        path, doc = self._event_doc(event_id)
        if not doc.get("byStudent"):
            raise Forbidden(self._not_yours(doc))
        self.store.delete(path)
        self._events_cache.clear()
        if doc.get("provider") == "boost":
            self.tasks.calendar_soon()

    @staticmethod
    def _not_yours(doc: dict) -> str:
        if doc.get("provider") == "boost":
            return "This event was added by Boost, so it can't be changed here."
        return "This event comes from your other calendar. Change it there, and Boost will show the change."

    def change_event(self, event_id: str, change: EventChange) -> EventOut:
        path, doc = self._event_doc(event_id)
        fields = change.model_fields_set
        updates: dict = {}
        if "details" in fields and change.details is not None:
            if not doc.get("byStudent"):
                raise Forbidden(self._not_yours(doc))
            d = change.details
            updates.update(
                {
                    "title": d.title,
                    **self._event_times(d),
                    "description": d.description,
                    "location": d.location,
                    "joinUrl": d.link,
                    "updatedAt": iso(),
                }
            )
        if "colour" in fields:
            updates["colour"] = change.colour
        if "icon" in fields:
            updates["icon"] = change.icon
        if "tags" in fields:
            tags: list[str] = []
            for tag in change.tags or []:
                tag = tag.strip().lstrip("#").strip().lower().replace(" ", "-")[:30]
                if tag and tag not in tags:
                    tags.append(tag)
            updates["tags"] = tags[:12]
        if "steps" in fields:
            updates["steps"] = [
                {"id": s.id or self.store.new_id()[:10], "title": " ".join(s.title.split()), "done": s.done}
                for s in change.steps or []
            ]
        doc = self.store.update(path, updates) if updates else doc
        self._events_cache.clear()
        if "details" in fields and doc.get("provider") == "boost":
            self.tasks.calendar_soon()
        return self._out(doc)

    # ---------- "press Enter to give it a time" ----------
    def _busy(self, day: str) -> list[tuple[int, int]]:
        """Times already taken on a day: planned blocks if there's a plan, else timed tasks and meetings."""
        if self._doc(day) or day == self.tasks.today:
            return [(b.start, b.end) for b in self.plan(day).blocks if b.kind in ("task", "break", "rest", "event")]
        busy = []
        for t in self._day_tasks(day):
            if t.when == "timed" and t.start_minute is not None and t.status != "done":
                busy.append((t.start_minute, t.start_minute + (t.total_minutes or DEFAULT_MINUTES)))
        busy += [(e.start, e.end) for e in self.events(day) if not e.all_day]
        return busy

    def find_free_slot(self, task_id: str, days_ahead: int = 14) -> tuple[str, int]:
        """The first time inside the working day that fits the whole task, today included."""
        task = self.tasks.get(task_id)
        length = task.total_minutes or DEFAULT_MINUTES
        local = now().astimezone(zone(self.tasks.tz))
        longest_day = 0
        for n in range(days_ahead):
            day = add_days(self.tasks.today, n)
            settings = self.settings(day)
            longest_day = max(longest_day, settings.finish - settings.start)
            earliest = settings.start
            if n == 0:
                # Not in the past, and rounded up to the next quarter hour.
                minute = local.hour * 60 + local.minute
                earliest = max(earliest, -(-minute // 15) * 15)
            busy = sorted(
                (a, b)
                for a, b in self._busy(day)
                if not (task.when == "timed" and task.day == day and task.start_minute == a)
            )
            cursor = earliest
            for a, b in busy:
                if a - cursor >= length:
                    break
                if b > cursor:
                    cursor = -(-(b + settings.buffer) // 5) * 5
            if cursor + length <= settings.finish:
                return day, cursor
        if length > longest_day:
            raise BadRequest(
                "This task is longer than your working day, so there is no free time that fits all of it. "
                "Drag it onto a time yourself, or split it into smaller tasks.",
                "too_long",
            )
        raise BadRequest("There's no free time in the next two weeks. Pick a time yourself instead.", "no_time")

    def place(self, task_id: str) -> Task:
        day, start = self.find_free_slot(task_id)
        task, _ = self.tasks.change(task_id, TaskChange(day=day, start_minute=start, when="timed"))
        return task

    # ---------- calendar ----------
    def calendar(self, start: str, days: int) -> Calendar:
        self.tasks.roll_forward()
        out = []
        for n in range(days):
            day = add_days(start, n)
            day_tasks = self._day_tasks(day)
            if self._doc(day) or day == self.tasks.today:
                plan = self.plan(day)
                blocks = [b for b in plan.blocks if b.kind in ("task", "break", "rest", "event")]
                all_day = [t for t in day_tasks if t.when == "anytime"]
            else:
                blocks = []
                for t in day_tasks:
                    if t.when == "timed" and t.start_minute is not None:
                        length = t.total_minutes or DEFAULT_MINUTES
                        blocks.append(
                            BlockOut(
                                key=f"t-{t.id}",
                                kind="task",
                                start=t.start_minute,
                                end=t.start_minute + length,
                                minutes=length,
                                fixed=True,
                                task=t,
                            )
                        )
                all_day = [t for t in day_tasks if t.when != "timed"]
                blocks += [
                    BlockOut(
                        key=f"e-{e.id}",
                        kind="event",
                        start=e.start,
                        end=e.end,
                        minutes=e.end - e.start,
                        fixed=True,
                        label=e.title,
                        event=EventOut.model_validate(e.to_doc()),
                    )
                    for e in self.events(day)
                    if not e.all_day
                ]
            out.append(
                CalendarDay(
                    day=day,
                    blocks=sorted(blocks, key=lambda b: b.start),
                    all_day=Tasks._sort(all_day),
                    all_day_events=[EventOut.model_validate(e.to_doc()) for e in self.events(day) if e.all_day],
                )
            )
        unscheduled = [t for t in self.tasks.open_tasks() if t.when == "inbox"]
        return Calendar(start=start, days=out, unscheduled=Tasks._sort(unscheduled))
