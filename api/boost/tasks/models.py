from typing import Literal

from pydantic import Field, field_validator, model_validator

from ..common.model import ApiModel

Colour = Literal["work", "school", "personal", "health", "grey"]
Priority = Literal["high", "medium", "low"]
Difficulty = Literal["easy", "medium", "hard"]
Status = Literal["todo", "doing", "done", "letGo"]
When = Literal["inbox", "timed", "allDay", "anytime"]
Source = Literal[
    "manual",
    "brainDump",
    "meeting",
    "mentor",
    "capture",
    "suggestion",
    "routine",
    "template",
    "appleReminders",
    "writing",
]
View = Literal["inbox", "today", "upcoming", "anytime", "done", "letGo", "all"]
RepeatRule = Literal["none", "daily", "weekdays", "weekly", "monthly"]

DAY_PATTERN = r"^\d{4}-\d{2}-\d{2}$"


def _clean_text(value: str | None) -> str | None:
    if value is None:
        return None
    value = " ".join(value.split())
    return value


def _without(data, keys: set[str]):
    """Leaves out the given fields when they are sent as null: for these, null means "no change"."""
    if not isinstance(data, dict):
        return data
    return {k: v for k, v in data.items() if not (v is None and k in keys)}


def _without_empty(data):
    """A document saved earlier with empty (null) values: those fields take their usual default."""
    if not isinstance(data, dict):
        return data
    return {k: v for k, v in data.items() if v is not None}


class TaskList(ApiModel):
    id: str
    name: str
    colour: Colour = "grey"
    order: float = 0
    built_in: bool = False

    @model_validator(mode="before")
    @classmethod
    def _fill_gaps(cls, data):
        data = _without_empty(data)
        if isinstance(data, dict) and not str(data.get("name") or "").strip():
            data["name"] = "Untitled list"
        return data


class ListIn(ApiModel):
    name: str = Field(min_length=1, max_length=40)
    colour: Colour = "grey"

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = _clean_text(v) or ""
        if not v:
            raise ValueError("Please give the list a name.")
        return v


class ListChange(ApiModel):
    name: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    order: float | None = None

    @model_validator(mode="before")
    @classmethod
    def _skip_empty(cls, data):
        return _without(data, {"name", "colour", "order"})

    @field_validator("name")
    @classmethod
    def _name(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = _clean_text(v) or ""
        if not v:
            raise ValueError("Please give the list a name.")
        return v


class Step(ApiModel):
    id: str
    title: str
    minutes: int | None = None
    difficulty: Difficulty | None = None
    done: bool = False

    @model_validator(mode="before")
    @classmethod
    def _fill_gaps(cls, data):
        data = _without_empty(data)
        if isinstance(data, dict) and not str(data.get("title") or "").strip():
            data["title"] = "Untitled step"
        return data


class StepIn(ApiModel):
    title: str = Field(min_length=1, max_length=200)
    minutes: int | None = Field(default=None, ge=1, le=480)
    difficulty: Difficulty | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        v = _clean_text(v) or ""
        if not v:
            raise ValueError("Please write what the step is.")
        return v


class StepChange(ApiModel):
    title: str | None = Field(default=None, max_length=200)
    minutes: int | None = Field(default=None, ge=1, le=480)
    difficulty: Difficulty | None = None
    done: bool | None = None

    @model_validator(mode="before")
    @classmethod
    def _skip_empty(cls, data):
        # minutes and difficulty can be cleared; a step always keeps a name and a done mark.
        return _without(data, {"title", "done"})

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = _clean_text(v) or ""
        if not v:
            raise ValueError("Please write what the step is.")
        return v


class Repeat(ApiModel):
    rule: RepeatRule = "none"
    # 0 = Monday ... 6 = Sunday, used by "weekly"
    weekdays: list[int] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _fill_gaps(cls, data):
        return _without_empty(data)

    @field_validator("weekdays")
    @classmethod
    def _days(cls, v: list[int]) -> list[int]:
        return sorted({d for d in v if 0 <= d <= 6})


class PrioritySuggestion(ApiModel):
    value: Priority
    reason: str


class TaskBase(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=5000)
    list_id: str | None = None
    when: When | None = None
    day: str | None = Field(default=None, pattern=DAY_PATTERN)
    start_minute: int | None = Field(default=None, ge=0, le=24 * 60 - 1)
    minutes: int | None = Field(default=None, ge=1, le=12 * 60)
    priority: Priority | None = None
    difficulty: Difficulty | None = None
    status: Status | None = None
    tags: list[str] | None = None
    colour: Colour | None = None
    icon: str | None = Field(default=None, max_length=30)
    repeat: Repeat | None = None
    deadline: str | None = None
    reminders: list[int] | None = None
    email_reminders: bool | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = _clean_text(v) or ""
        if not v:
            raise ValueError("Please write what the task is.")
        return v

    @field_validator("tags")
    @classmethod
    def _tags(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return v
        clean = []
        for tag in v:
            tag = tag.strip().lstrip("#").strip().lower().replace(" ", "-")[:30]
            if tag and tag not in clean:
                clean.append(tag)
        return clean[:12]

    @field_validator("reminders")
    @classmethod
    def _reminders(cls, v: list[int] | None) -> list[int] | None:
        if v is None:
            return v
        # 0 means "at the time itself" (the deadline, or the start time when there is no deadline).
        return sorted({m for m in v if 0 <= m <= 14 * 24 * 60}, reverse=True)[:5]

    @field_validator("deadline")
    @classmethod
    def _deadline(cls, v: str | None) -> str | None:
        if v in (None, ""):
            return None
        from ..common.clock import iso, parse_iso

        try:
            return iso(parse_iso(v))
        except ValueError as exc:
            raise ValueError("Pick a date and time for the deadline.") from exc


class TaskIn(TaskBase):
    title: str = Field(min_length=1, max_length=200)
    steps: list[StepIn] = Field(default_factory=list, max_length=30)
    source: Source = "manual"
    meeting_id: str | None = None

    @model_validator(mode="after")
    def _when(self):
        if self.when is None:
            self.when = "timed" if self.start_minute is not None and self.day else ("allDay" if self.day else "inbox")
        return self


# Fields a task always has. Sent as null they change nothing (notes, list, day, time, length,
# feeling, colour, icon and deadline can be cleared with null).
NEVER_EMPTY = {
    "title",
    "when",
    "priority",
    "status",
    "tags",
    "repeat",
    "reminders",
    "emailReminders",
    "email_reminders",
}


class TaskChange(TaskBase):
    @model_validator(mode="before")
    @classmethod
    def _skip_empty(cls, data):
        return _without(data, NEVER_EMPTY)


class Task(ApiModel):
    id: str
    title: str
    notes: str | None = None
    list_id: str | None = None
    when: When = "inbox"
    day: str | None = None
    start_minute: int | None = None
    minutes: int | None = None
    priority: Priority = "medium"
    priority_suggestion: PrioritySuggestion | None = None
    difficulty: Difficulty | None = None
    status: Status = "todo"
    tags: list[str] = Field(default_factory=list)
    colour: Colour | None = None
    icon: str | None = None
    steps: list[Step] = Field(default_factory=list)
    repeat: Repeat = Field(default_factory=Repeat)
    deadline: str | None = None
    reminders: list[int] = Field(default_factory=list)
    email_reminders: bool = False
    moved_from: str | None = None
    order: float = 0
    source: Source = "manual"
    meeting_id: str | None = None
    template_id: str | None = None
    created_at: str
    updated_at: str
    done_at: str | None = None

    @model_validator(mode="before")
    @classmethod
    def _fill_gaps(cls, data):
        """A task saved earlier with an empty value still opens in Tasks and on the calendar."""
        data = _without_empty(data)
        if not isinstance(data, dict):
            return data
        if not str(data.get("title") or "").strip():
            data["title"] = "Untitled task"
        steps = data.get("steps")
        if isinstance(steps, list):
            data["steps"] = [
                {**s, "id": s.get("id") or f"s{i}"} if isinstance(s, dict) else s
                for i, s in enumerate(x for x in steps if x is not None)
            ]
        stamp = data.get("updatedAt") or data.get("createdAt") or ""
        data.setdefault("createdAt", stamp)
        data.setdefault("updatedAt", stamp)
        return data

    @property
    def total_minutes(self) -> int | None:
        if self.minutes:
            return self.minutes
        step_minutes = [s.minutes for s in self.steps if s.minutes]
        return sum(step_minutes) if step_minutes else None


class OrderIn(ApiModel):
    ids: list[str] = Field(min_length=1, max_length=500)


class Summary(ApiModel):
    today: str
    views: dict[str, int]
    lists: dict[str, int]
    week_start: str
