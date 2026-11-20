import re
from typing import Literal

from pydantic import Field, field_validator, model_validator

from ..common.model import ApiModel
from ..tasks.models import DAY_PATTERN, Task

MINUTE = Field(ge=0, le=24 * 60)


class PlanSettings(ApiModel):
    start: int = Field(default=9 * 60, ge=0, le=24 * 60)
    finish: int = Field(default=17 * 60, ge=0, le=24 * 60)
    buffer: int = Field(default=5, ge=0, le=15)
    rest_every: int = Field(default=0, ge=0, le=240)
    rest_minutes: int = Field(default=10, ge=5, le=30)

    @model_validator(mode="after")
    def _order(self):
        if self.finish <= self.start:
            raise ValueError("The day needs to finish after it starts.")
        return self


class PlanMove(ApiModel):
    """A day (and, if given, a time) picked for a task in Plan My Day."""

    task_id: str
    day: str = Field(pattern=DAY_PATTERN)
    start_minute: int | None = Field(default=None, ge=0, lt=24 * 60)


class PlanIn(PlanSettings):
    task_ids: list[str] = Field(default_factory=list, max_length=60)
    # Tasks taken off this day go to the Inbox, unless they are listed here.
    moves: list[PlanMove] = Field(default_factory=list, max_length=60)
    # Ticked tasks that had no day: the day and time picked for each (this day, or another one).
    placements: list[PlanMove] = Field(default_factory=list, max_length=60)


class EventStep(ApiModel):
    id: str
    title: str
    done: bool = False


class EventOut(ApiModel):
    id: str
    title: str
    # The day it is shown on (the day it starts, for one event on its own).
    day: str | None = None
    start: int
    end: int
    all_day: bool
    provider: str
    source: str
    calendar: str | None = None
    location: str | None = None
    join_url: str | None = None
    description: str | None = None
    # Other web addresses in the description or location (the join link is in join_url).
    links: list[str] = []
    # True for events the student added in Boost: they can change or delete them here.
    editable: bool = False
    icon: str | None = None
    tags: list[str] = []
    colour: str | None = None
    steps: list[EventStep] = []


class EventStepIn(ApiModel):
    id: str | None = None
    title: str = Field(min_length=1, max_length=200)
    done: bool = False


class EventDetails(ApiModel):
    """What an event added in Boost is: a meeting or appointment, not a task."""

    title: str = Field(min_length=1, max_length=200)
    day: str = Field(pattern=DAY_PATTERN)
    all_day: bool = False
    start_minute: int | None = Field(default=None, ge=0, le=24 * 60 - 1)
    end_minute: int | None = Field(default=None, ge=1, le=24 * 60)
    description: str | None = Field(default=None, max_length=2000)
    location: str | None = Field(default=None, max_length=200)
    link: str | None = Field(default=None, max_length=500)

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Please give the event a name.")
        return v

    @field_validator("description", "location")
    @classmethod
    def _text(cls, v: str | None) -> str | None:
        return (v or "").strip() or None

    @field_validator("link")
    @classmethod
    def _link(cls, v: str | None) -> str | None:
        v = (v or "").strip()
        if not v:
            return None
        if not re.match(r"^https?://\S+$", v, re.IGNORECASE):
            raise ValueError("Paste the whole link, starting with https://")
        return v

    @model_validator(mode="after")
    def _times(self):
        if self.all_day:
            self.start_minute = self.end_minute = None
            return self
        if self.start_minute is None or self.end_minute is None:
            raise ValueError("Pick a start and end time, or choose All day.")
        if self.end_minute <= self.start_minute:
            raise ValueError("The event needs to end after it starts.")
        return self


class EventChange(ApiModel):
    """Changes to a calendar event.

    Personal touches (colour, icon, tags, steps) work on every event and stay in Boost; they never
    change the invite itself. `details` changes the event itself, and only works for events the
    student added in Boost.
    """

    colour: Literal["work", "school", "personal", "health", "grey"] | None = None
    icon: str | None = Field(default=None, max_length=30)
    tags: list[str] | None = None
    steps: list[EventStepIn] | None = Field(default=None, max_length=20)
    details: EventDetails | None = None


class ReshuffleNote(ApiModel):
    """The latest change Boost made to the plan by itself, for the banner on Calendar."""

    id: str
    kind: Literal["extend", "later", "tomorrow"]
    title: str
    minutes: int = 0
    was: int = 0
    moved: int = 0
    created_at: str


class BlockOut(ApiModel):
    key: str
    kind: Literal["task", "break", "rest", "gap", "event"]
    start: int
    end: int
    minutes: int
    fixed: bool = False
    after_finish: bool = False
    label: str | None = None
    task: Task | None = None
    event: EventOut | None = None


class Workload(ApiModel):
    work_minutes: int
    break_minutes: int
    window_minutes: int
    free_minutes: int
    level: Literal["comfortable", "full", "too_much"]
    ends_at: int
    message: str


class Plan(ApiModel):
    day: str
    today: str
    is_today: bool
    settings: PlanSettings
    blocks: list[BlockOut]
    anytime: list[Task] = []
    all_day_events: list[EventOut] = []
    workload: Workload
    saved: bool
    moved_count: int = 0


class Candidates(ApiModel):
    day: str
    moved: list[Task]
    planned: list[Task]
    due_soon: list[Task]
    inbox_and_anytime: list[Task]
    settings: PlanSettings


class BreakIn(ApiModel):
    minutes: int = Field(default=10, ge=1, le=120)
    label: str = Field(default="Break", max_length=60)


class ExtendIn(ApiModel):
    minutes: int = Field(ge=1, le=240)


class MoveIn(ApiModel):
    to: Literal["later", "tomorrow"]


class OrderIn(ApiModel):
    keys: list[str] = Field(min_length=1, max_length=100)


class Reshuffle(ApiModel):
    id: str
    message: str
    # The same sentence as a template with its values, so the website can show it in the student's
    # language. "time" is a minute of the day.
    template: str = ""
    values: dict[str, str | int] = Field(default_factory=dict)

    def say(self, template: str, **values: str | int) -> "Reshuffle":
        shown = {k: _clock(v) if k == "time" and isinstance(v, int) else v for k, v in values.items()}
        self.message = template.format(**shown)
        self.template = template
        self.values = values
        return self

    @classmethod
    def note(cls, template: str, reshuffle_id: str = "", **values: str | int) -> "Reshuffle":
        return cls(id=reshuffle_id, message="").say(template, **values)


def _clock(minute: int) -> str:
    hour = (minute // 60) % 24
    return f"{hour % 12 or 12}:{minute % 60:02d} {'AM' if hour < 12 else 'PM'}"


class PlanChange(ApiModel):
    plan: Plan
    reshuffle: Reshuffle | None = None


class CalendarDay(ApiModel):
    day: str
    blocks: list[BlockOut]
    all_day: list[Task]
    all_day_events: list[EventOut] = []


class Calendar(ApiModel):
    start: str
    days: list[CalendarDay]
    unscheduled: list[Task]
