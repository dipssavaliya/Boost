"""Templates and routines: a task you do again and again, saved once.

A template is used when you choose ("Use this template"). A routine is the same thing for a part of
your day, like the start of the morning ("Add to tomorrow"). With Repeat on, a copy adds itself the
evening before each of its days, so it is ready in the plan.
"""

from datetime import datetime, timedelta

from ..common.clock import add_days, iso, local_iso, now, parse_day, zone
from ..common.secret_text import seal, unseal
from ..errors import BadRequest, NotFound
from ..store import Store
from ..tasks.models import StepIn, TaskIn
from ..tasks.service import Tasks
from .models import Made, Template, TemplateChange, TemplateIn

# A repeating copy is added once it is this late on the day before.
ADD_FROM_HOUR = 17


class Templates:
    def __init__(self, store: Store, uid: str, time_zone: str | None):
        self.store = store
        self.uid = uid
        self.tz = time_zone
        self.tasks = Tasks(store, uid, time_zone)

    def _path(self, template_id: str = "") -> str:
        base = f"users/{self.uid}/templates"
        return f"{base}/{template_id}" if template_id else base

    def _to_model(self, doc: dict) -> Template:
        return Template.model_validate({**doc, "notes": unseal(doc.get("notes"))})

    def all(self) -> list[Template]:
        docs = self.store.query(self._path())
        return sorted((self._to_model(d) for d in docs), key=lambda t: (t.kind != "routine", t.name.lower()))

    def get(self, template_id: str) -> Template:
        doc = self.store.get(self._path(template_id))
        if doc is None:
            raise NotFound("template")
        return self._to_model(doc)

    def _steps(self, steps: list[StepIn]) -> list[dict]:
        return [{**s.to_doc(), "id": self.store.new_id()[:10]} for s in steps]

    def _check(self, doc: dict) -> dict:
        if doc.get("when") == "timed" and doc.get("startMinute") is None:
            raise BadRequest("A timed one needs a start time.")
        if doc.get("when") != "timed":
            doc["startMinute"] = None
        if doc.get("listId") and doc["listId"] not in {x.id for x in self.tasks.lists()}:
            raise BadRequest("That list couldn't be found. Pick one of your lists.")
        return doc

    def create(self, data: TemplateIn) -> Template:
        stamp = iso()
        doc = data.to_doc(exclude={"steps"}, exclude_none=True)
        doc.update(
            {
                "notes": seal(data.notes),
                "priority": data.priority or "medium",
                "when": data.when or ("timed" if data.start_minute is not None else "anytime"),
                "tags": data.tags or [],
                "weekdays": data.weekdays or [],
                "repeat": bool(data.repeat),
                "reminders": data.reminders or [],
                "emailReminders": bool(data.email_reminders),
                "steps": self._steps(data.steps or []),
                "lastMadeFor": None,
                "createdAt": stamp,
                "updatedAt": stamp,
            }
        )
        saved = self.store.set(self._path(self.store.new_id()), self._check(doc))
        return self._to_model(saved)

    def change(self, template_id: str, change: TemplateChange) -> Template:
        current = self.get(template_id)
        fields = change.model_fields_set
        updates = change.to_doc(include=fields - {"steps"})
        if "notes" in fields:
            updates["notes"] = seal(change.notes)
        if "steps" in fields:
            updates["steps"] = self._steps(change.steps or [])
        for key in ("tags", "weekdays", "reminders"):
            if key in updates and updates[key] is None:
                updates[key] = []
        merged = self._check({**current.to_doc(), **updates})
        updates["startMinute"] = merged.get("startMinute")
        updates["updatedAt"] = iso()
        return self._to_model(self.store.update(self._path(template_id), updates))

    def delete(self, template_id: str) -> None:
        self.get(template_id)
        self.store.delete(self._path(template_id))

    # ---------- making a task ----------
    def _fits(self, template: Template, day: str) -> bool:
        return not template.weekdays or parse_day(day).weekday() in template.weekdays

    def next_day(self, template: Template) -> str:
        """Routines go to tomorrow. Templates go to their next day, today included if it hasn't started yet."""
        today = self.tasks.today
        if template.kind == "routine":
            first = add_days(today, 1)
        else:
            local = now().astimezone(zone(self.tz))
            started = template.start_minute is not None and template.start_minute <= local.hour * 60 + local.minute
            first = add_days(today, 1) if started else today
        for n in range(8):
            day = add_days(first, n)
            if self._fits(template, day):
                return day
        return first

    def make(self, template_id: str, day: str | None = None) -> Made:
        template = self.get(template_id)
        day = day or self.next_day(template)
        task = self._make_for(template, day)
        return Made(template=template, task=task)

    def _make_for(self, template: Template, day: str):
        deadline = None
        if template.deadline_minute is not None:
            m = template.deadline_minute
            deadline = local_iso(day, f"{m // 60:02d}:{m % 60:02d}", self.tz)
        task = self.tasks.create(
            TaskIn(
                title=template.name,
                notes=template.notes,
                list_id=template.list_id,
                colour=template.colour,
                icon=template.icon,
                tags=template.tags,
                priority=template.priority,
                difficulty=template.difficulty,
                when=template.when,
                day=day,
                start_minute=template.start_minute if template.when == "timed" else None,
                minutes=template.minutes,
                deadline=deadline,
                reminders=template.reminders,
                email_reminders=template.email_reminders,
                steps=[StepIn(title=s.title, minutes=s.minutes, difficulty=s.difficulty) for s in template.steps],
                source="routine" if template.kind == "routine" else "template",
            )
        )
        self.store.update(f"users/{self.uid}/tasks/{task.id}", {"templateId": template.id})
        if not template.last_made_for or day > template.last_made_for:
            self.store.update(self._path(template.id), {"lastMadeFor": day})
        return self.tasks.get(task.id)

    def add_due_copies(self, moment: datetime | None = None) -> int:
        """Adds tomorrow's copy of each repeating template, once, from the evening before."""
        local = (moment or now()).astimezone(zone(self.tz))
        if local.hour < ADD_FROM_HOUR:
            targets = [local.date().isoformat()]
        else:
            targets = [local.date().isoformat(), (local.date() + timedelta(days=1)).isoformat()]
        made = 0
        for template in self.all():
            if not template.repeat:
                continue
            for day in targets:
                if not self._fits(template, day) or (template.last_made_for and template.last_made_for >= day):
                    continue
                if day < template.created_at[:10]:
                    continue
                already = self.store.query(
                    f"users/{self.uid}/tasks", [("templateId", "==", template.id), ("day", "==", day)], limit=1
                )
                if not already:
                    self._make_for(template, day)
                    made += 1
                self.store.update(self._path(template.id), {"lastMadeFor": day})
                template.last_made_for = day
        return made
