"""Task engine: lists, tasks, steps, views, gentle rollover and repeating tasks."""

from ..common.clock import add_days, day_str, iso, local_iso, now, parse_day, today, zone
from ..common.secret_text import seal, unseal
from ..errors import BadRequest, NotFound
from ..store import Store
from . import repeat
from .models import ListIn, Step, StepChange, StepIn, Task, TaskChange, TaskIn, TaskList

BUILT_IN_LISTS = [("work", "Work"), ("school", "School"), ("personal", "Personal"), ("health", "Health")]
OPEN = ("todo", "doing")


class Tasks:
    """All task operations for one student."""

    def __init__(self, store: Store, uid: str, time_zone: str | None):
        self.store = store
        self.uid = uid
        self.tz = time_zone
        self.today = day_str(today(time_zone))

    # ---------- paths ----------
    def _lists(self) -> str:
        return f"users/{self.uid}/lists"

    def _tasks(self) -> str:
        return f"users/{self.uid}/tasks"

    # ---------- lists ----------
    def lists(self) -> list[TaskList]:
        docs = self.store.query(self._lists())
        # The four starting lists are made once. A student who deleted every list keeps it that way.
        if not docs and not (self.store.get(f"users/{self.uid}") or {}).get("listsChanged"):
            for i, (key, name) in enumerate(BUILT_IN_LISTS):
                docs.append(
                    self.store.set(f"{self._lists()}/{key}", {"name": name, "colour": key, "order": i, "builtIn": True})
                )
        return sorted((TaskList.model_validate(d) for d in docs), key=lambda x: (x.order, x.name))

    def add_list(self, data: ListIn) -> TaskList:
        order = max((x.order for x in self.lists()), default=0) + 1
        doc = self.store.set(f"{self._lists()}/{self.store.new_id()}", {**data.to_doc(), "order": order})
        return TaskList.model_validate(doc)

    def change_list(self, list_id: str, changes: dict) -> TaskList:
        self.lists()
        doc = self.store.update(f"{self._lists()}/{list_id}", changes)
        if doc is None:
            raise NotFound("list")
        return TaskList.model_validate(doc)

    def remove_list(self, list_id: str, with_tasks: bool = False) -> None:
        """Its tasks stay, without a list, unless the student chose to delete them too."""
        self.lists()
        if self.store.get(f"{self._lists()}/{list_id}") is None:
            raise NotFound("list")
        for doc in self.store.query(self._tasks(), [("listId", "==", list_id)]):
            if with_tasks:
                self.delete(doc["id"])
            else:
                self.store.update(f"{self._tasks()}/{doc['id']}", {"listId": None})
        self.store.delete(f"{self._lists()}/{list_id}")
        self.store.update(f"users/{self.uid}", {"listsChanged": True})

    def _check_list(self, list_id: str | None) -> None:
        if list_id and list_id not in {x.id for x in self.lists()}:
            raise BadRequest("That list couldn't be found. Pick one of your lists.")

    # ---------- reading ----------
    def _to_task(self, doc: dict) -> Task:
        doc = {**doc, "notes": unseal(doc.get("notes"))}
        return Task.model_validate(doc)

    def get(self, task_id: str) -> Task:
        doc = self.store.get(f"{self._tasks()}/{task_id}")
        if doc is None:
            raise NotFound("task")
        return self._to_task(doc)

    def all(self) -> list[Task]:
        return [self._to_task(d) for d in self.store.query(self._tasks())]

    # Screens that refresh often read only what they show, not every task ever done.
    def on_day(self, day: str) -> list[Task]:
        return [self._to_task(d) for d in self.store.query(self._tasks(), [("day", "==", day)])]

    def open_tasks(self) -> list[Task]:
        return [self._to_task(d) for d in self.store.query(self._tasks(), [("status", "in", list(OPEN))])]

    def done_since(self, moment: str) -> list[Task]:
        """Tasks ticked off at or after a moment (an ISO time)."""
        return [self._to_task(d) for d in self.store.query(self._tasks(), [("doneAt", ">=", moment)])]

    @staticmethod
    def _sort(items: list[Task]) -> list[Task]:
        rank = {"high": 0, "medium": 1, "low": 2}
        return sorted(items, key=lambda t: (t.order, rank[t.priority], t.created_at))

    def view(self, name: str, list_id: str | None = None, tag: str | None = None) -> list[Task]:
        self.roll_forward()
        items = self.all()
        if list_id:
            items = [t for t in items if t.list_id == list_id]
        if tag:
            items = [t for t in items if tag in t.tags]
        open_items = [t for t in items if t.status in OPEN]
        if name == "inbox":
            chosen = [t for t in open_items if t.when == "inbox"]
        elif name == "today":
            chosen = [t for t in items if t.day == self.today and t.status != "letGo"]
            chosen += [t for t in open_items if t.when == "anytime" and not t.day]
        elif name == "upcoming":
            chosen = [t for t in open_items if t.day and t.day > self.today]
            return sorted(
                chosen, key=lambda t: (t.day, t.start_minute if t.start_minute is not None else 9999, t.order)
            )
        elif name == "anytime":
            # Anytime means no day yet: one given a day is listed on that day instead.
            chosen = [t for t in open_items if t.when == "anytime" and not t.day]
        elif name == "done":
            done = [t for t in items if t.status == "done"]
            return sorted(done, key=lambda t: t.done_at or "", reverse=True)[:100]
        elif name == "letGo":
            chosen = [t for t in items if t.status == "letGo"]
        else:
            chosen = [t for t in items if t.status != "letGo"]
        return self._sort(chosen)

    def summary(self) -> dict:
        self.roll_forward()
        items = self.all()
        open_items = [t for t in items if t.status in OPEN]
        monday = add_days(self.today, -parse_day(self.today).weekday())
        week_start = local_iso(monday, "00:00", self.tz)
        views = {
            "inbox": sum(t.when == "inbox" for t in open_items),
            "today": sum(t.day == self.today for t in open_items)
            + sum(t.when == "anytime" and not t.day for t in open_items),
            "upcoming": sum(bool(t.day and t.day > self.today) for t in open_items),
            "anytime": sum(t.when == "anytime" and not t.day for t in open_items),
            "done": sum(t.status == "done" and (t.done_at or "") >= week_start for t in items),
            "letGo": sum(t.status == "letGo" for t in items),
        }
        lists: dict[str, int] = {}
        for t in open_items:
            if t.list_id:
                lists[t.list_id] = lists.get(t.list_id, 0) + 1
        return {"today": self.today, "views": views, "lists": lists, "weekStart": monday}

    # ---------- writing ----------
    def _next_order(self) -> float:
        orders = [t.order for t in self.all()]
        return (max(orders) + 1) if orders else 0

    @staticmethod
    def _normalise_when(doc: dict) -> dict:
        when = doc.get("when")
        if when == "inbox":
            doc.update({"day": None, "startMinute": None})
        elif when in ("allDay", "anytime"):
            doc["startMinute"] = None
        elif when == "timed" and (not doc.get("day") or doc.get("startMinute") is None):
            raise BadRequest("A timed task needs a day and a start time.")
        if when == "allDay" and not doc.get("day"):
            raise BadRequest("Pick a day for an all-day task.")
        return doc

    def _onto_today(self, doc: dict) -> dict:
        """An unfinished task on a day that has gone by moves to today, as the morning move does.
        Without this it would sit on that day, missing from Inbox, Today and Upcoming."""
        if doc.get("status", "todo") not in OPEN or not doc.get("day") or doc["day"] >= self.today:
            return {}
        moved = {"day": self.today, "movedFrom": doc.get("movedFrom") or doc["day"]}
        if doc.get("when") == "timed":
            moved.update({"when": "allDay", "startMinute": None})
        return moved

    def refuse_past(self, when: str | None, day: str | None, start_minute: int | None) -> None:
        """A new task can't be given a time that has already gone by (in the student's time zone)."""
        if when != "timed" or not day or start_minute is None:
            return
        local = now().astimezone(zone(self.tz))
        if day < self.today or (day == self.today and start_minute < local.hour * 60 + local.minute):
            raise BadRequest("That time has already passed. Pick a later time.", "past_time")

    def create(self, data: TaskIn) -> Task:
        self._check_list(data.list_id)
        now = iso()
        doc = data.to_doc(exclude={"steps"})
        doc.update(
            {
                "notes": seal(data.notes),
                "priority": data.priority or "medium",
                "status": data.status or "todo",
                "tags": data.tags or [],
                "repeat": (data.repeat.to_doc() if data.repeat else {"rule": "none", "weekdays": []}),
                "reminders": data.reminders or [],
                "emailReminders": bool(data.email_reminders),
                "steps": [{**s.to_doc(), "id": self.store.new_id()[:10], "done": False} for s in data.steps],
                "order": self._next_order(),
                "movedFrom": None,
                "createdAt": now,
                "updatedAt": now,
                "doneAt": None,
            }
        )
        doc = self._normalise_when(doc)
        # Something brought in with a day that has gone by (a reminder, a meeting) lands on today.
        doc.update(self._onto_today(doc))
        saved = self.store.set(f"{self._tasks()}/{self.store.new_id()}", doc)
        self._calendar_soon(saved)
        return self._to_task(saved)

    def _calendar_soon(self, *docs: dict | None) -> None:
        """A task with a day was added, moved or removed: connected Google and Outlook calendars get it
        straight away, not after the usual 15-minute update."""
        if any(d and d.get("day") for d in docs):
            self.calendar_soon()

    def calendar_soon(self) -> None:
        """Something shown in the student's own calendar changed in Boost: send it now, with the
        background run as the safety net."""
        from ..connections.service import send_soon, waiting_to_send

        marked = False
        for c in self.store.query(f"users/{self.uid}/connections"):
            if waiting_to_send(c):
                marked = True
                if not c.get("pushPending"):
                    self.store.update(f"users/{self.uid}/connections/{c['id']}", {"pushPending": True})
        if marked:
            send_soon(self.store, self.uid, self.tz)

    def change(self, task_id: str, change: TaskChange) -> tuple[Task, Task | None]:
        """Returns the task, and the next copy if a repeating task was just finished."""
        current = self.get(task_id)
        fields = change.model_fields_set
        updates = change.to_doc(include=fields)
        if "list_id" in fields:
            self._check_list(change.list_id)
        if "notes" in fields:
            updates["notes"] = seal(change.notes)
        if "repeat" in fields and change.repeat is not None:
            updates["repeat"] = change.repeat.to_doc()
        # Picking a new day on purpose starts fresh: no "moved from" label.
        if "day" in fields and change.day != current.day:
            updates["movedFrom"] = None
        merged = {**current.to_doc(), **updates}
        if fields & {"when", "day", "start_minute"}:
            if "when" not in fields:
                if not merged.get("day"):
                    merged["when"] = "anytime" if merged["when"] == "anytime" else "inbox"
                elif merged.get("startMinute") is not None:
                    merged["when"] = "timed"
                elif merged["when"] in ("inbox", "timed"):
                    merged["when"] = "allDay"
            merged = self._normalise_when(merged)
            updates.update({k: merged[k] for k in ("when", "day", "startMinute")})
        follow_up = None
        if "status" in fields and change.status != current.status:
            updates["doneAt"] = iso() if change.status == "done" else None
            if change.status == "done" and current.repeat.rule != "none":
                follow_up = self._repeat_next(current)
                updates["nextCopyId"] = follow_up.id if follow_up else None
            elif current.status == "done" and self._take_back_copy(task_id):
                updates["nextCopyId"] = None
        final = {**current.to_doc(), **updates}
        if self._onto_today(final):
            # Picking a day that has gone by is refused; a task brought back on an old day comes to today.
            if "day" in fields and change.day != current.day:
                raise BadRequest("That day has already passed. Pick today or a later day.", "past_day")
            updates.update(self._onto_today(final))
        updates["updatedAt"] = iso()
        doc = self.store.update(f"{self._tasks()}/{task_id}", updates)
        self._calendar_soon(current.to_doc(), doc)
        return self._to_task(doc), follow_up

    def _next_copy(self, task_id: str) -> dict | None:
        """The copy that finishing this repeating task added, while it is still there."""
        doc = self.store.get(f"{self._tasks()}/{task_id}") or {}
        copy_id = doc.get("nextCopyId")
        return self.store.get(f"{self._tasks()}/{copy_id}") if copy_id else None

    def _take_back_copy(self, task_id: str) -> bool:
        """Un-ticking a repeating task removes the next copy again, unless the student already started it.
        Returns False when a started copy stays, so ticking again later uses that one."""
        copy = self._next_copy(task_id)
        if copy is None:
            return True
        if copy.get("status") != "todo" or any((s or {}).get("done") for s in copy.get("steps") or []):
            return False
        self.store.delete(f"{self._tasks()}/{copy['id']}")
        return True

    def _repeat_next(self, task: Task) -> Task | None:
        # Ticked again after un-ticking: the copy kept from last time is the next one; never a second copy.
        kept = self._next_copy(task.id)
        if kept is not None:
            return self._to_task(kept)
        base = parse_day(task.day) if task.day else today(self.tz)
        nxt = repeat.next_day(task.repeat, base)
        if nxt is None:
            return None
        data = TaskIn(
            title=task.title,
            list_id=task.list_id,
            when=task.when if task.when != "inbox" else "allDay",
            day=day_str(nxt),
            start_minute=task.start_minute,
            minutes=task.minutes,
            priority=task.priority,
            difficulty=task.difficulty,
            tags=task.tags,
            colour=task.colour,
            icon=task.icon,
            repeat=task.repeat,
            reminders=task.reminders,
            email_reminders=task.email_reminders,
            steps=[StepIn(title=s.title, minutes=s.minutes, difficulty=s.difficulty) for s in task.steps],
            source=task.source,
        )
        nxt_task = self.create(data)
        if task.notes:
            self.store.update(f"{self._tasks()}/{nxt_task.id}", {"notes": seal(task.notes)})
        return self.get(nxt_task.id)

    def delete(self, task_id: str, tell_calendars: bool = True) -> None:
        """tell_calendars=False: the student deleted it in their own calendar, so there is nothing to send there."""
        task = self.get(task_id)
        self.store.delete(f"{self._tasks()}/{task_id}")
        if tell_calendars:
            self._calendar_soon(task.to_doc())

    def reorder(self, ids: list[str]) -> None:
        known = {t.id for t in self.all()}
        for i, task_id in enumerate(ids):
            if task_id in known:
                self.store.update(f"{self._tasks()}/{task_id}", {"order": i})

    # ---------- steps ----------
    def _save_steps(self, task: Task, steps: list[Step]) -> Task:
        doc = self.store.update(
            f"{self._tasks()}/{task.id}", {"steps": [s.to_doc() for s in steps], "updatedAt": iso()}
        )
        return self._to_task(doc)

    def add_steps(self, task_id: str, items: list[StepIn]) -> Task:
        task = self.get(task_id)
        if len(task.steps) + len(items) > 30:
            raise BadRequest("A task can have up to 30 steps. Try splitting it into two tasks.")
        new = [Step(id=self.store.new_id()[:10], **s.model_dump()) for s in items]
        task = self._save_steps(task, task.steps + new)
        if task.status == "todo" and any(s.done for s in task.steps):
            task, _ = self.change(task.id, TaskChange(status="doing"))
        return task

    def change_step(self, task_id: str, step_id: str, change: StepChange) -> Task:
        task = self.get(task_id)
        steps = list(task.steps)
        for i, step in enumerate(steps):
            if step.id == step_id:
                steps[i] = step.model_copy(update=change.model_dump(exclude_unset=True))
                break
        else:
            raise NotFound("step")
        task = self._save_steps(task, steps)
        # Ticking the first step means the task has started.
        if task.status == "todo" and any(s.done for s in task.steps):
            task, _ = self.change(task.id, TaskChange(status="doing"))
        return task

    def remove_step(self, task_id: str, step_id: str) -> Task:
        task = self.get(task_id)
        steps = [s for s in task.steps if s.id != step_id]
        if len(steps) == len(task.steps):
            raise NotFound("step")
        return self._save_steps(task, steps)

    def order_steps(self, task_id: str, ids: list[str]) -> Task:
        task = self.get(task_id)
        by_id = {s.id: s for s in task.steps}
        if set(ids) != set(by_id):
            raise BadRequest("The steps changed while you were moving them. Please try again.")
        return self._save_steps(task, [by_id[i] for i in ids])

    # ---------- gentle rollover ----------
    def roll_forward(self) -> int:
        """Unfinished tasks from earlier days move to today, marked "Moved from …". Never "overdue".

        Runs at most once a day per student (the profile remembers the last day it ran).
        """
        profile_path = f"users/{self.uid}"
        profile = self.store.get(profile_path) or {}
        if profile and not profile.get("doneAtChecked"):
            self._fill_done_at()
        if profile.get("rolledForwardOn") == self.today:
            return 0
        moved = 0
        for doc in self.store.query(self._tasks(), [("status", "in", list(OPEN))]):
            day = doc.get("day")
            if doc.get("status") in OPEN and day and day < self.today:
                updates = {
                    "day": self.today,
                    "movedFrom": doc.get("movedFrom") or day,
                    "updatedAt": iso(),
                }
                if doc.get("when") == "timed":
                    updates.update({"when": "allDay", "startMinute": None})
                self.store.update(f"{self._tasks()}/{doc['id']}", updates)
                moved += 1
        if profile:
            self.store.update(profile_path, {"rolledForwardOn": self.today, "lastMovedCount": moved})
        return moved

    def _fill_done_at(self) -> None:
        """Once per student: older finished tasks without a finish time get one, so reading tasks
        "finished since…" finds them."""
        for doc in self.store.query(self._tasks(), [("status", "==", "done")]):
            if not doc.get("doneAt"):
                when = doc.get("updatedAt") or doc.get("createdAt") or iso()
                self.store.update(f"{self._tasks()}/{doc['id']}", {"doneAt": when})
        self.store.update(f"users/{self.uid}", {"doneAtChecked": True})

    def tomorrow(self) -> str:
        return add_days(self.today, 1)
