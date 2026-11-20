import re
from typing import Literal

from pydantic import Field, field_validator, model_validator

from ..common.model import ApiModel

Feeling = Literal["great", "good", "okay", "hard", "very-hard"]
Range = Literal["week", "month", "internship"]


class StepsLeft(ApiModel):
    id: str
    title: str
    steps_done: int = 0
    steps: int = 0
    # Set for a task with a set time, so a task moved to later today shows its new time.
    start_minute: int | None = None


class TomorrowEvent(ApiModel):
    start: int
    title: str
    source: str


class Tomorrow(ApiModel):
    day: str
    events: list[TomorrowEvent]
    tasks: int
    minutes: int


class Reflection(ApiModel):
    feeling: Feeling | None = None
    went_well: str | None = None
    hard: str | None = None
    tomorrow_note: str | None = None
    finished_at: str | None = None


class ReflectionIn(ApiModel):
    feeling: Feeling | None = None
    went_well: str | None = Field(default=None, max_length=500)
    hard: str | None = Field(default=None, max_length=500)
    tomorrow_note: str | None = Field(default=None, max_length=300)
    finish: bool = False


class EveningReview(ApiModel):
    day: str
    tasks_done: int
    focus_minutes: int
    breaks_taken: int
    breaks_planned: int
    done: list[str]
    in_progress: list[StepsLeft]
    moving: list[StepsLeft]
    reflection: Reflection
    tomorrow: Tomorrow
    streak: int
    has_mentor: bool
    mentor_name: str | None = None


class Bar(ApiModel):
    label: str
    start: str
    value: int | None  # None for days that haven't happened yet


class Insight(ApiModel):
    kind: str
    values: dict


class Trophy(ApiModel):
    key: str
    title: str
    icon: str
    earned: bool
    count: int | None = None
    goal: int | None = None


class Milestone(ApiModel):
    id: str
    title: str
    day: str
    done: bool = False

    @model_validator(mode="before")
    @classmethod
    def _fill_gaps(cls, data):
        """A milestone saved with an empty value still shows.
        No title becomes "Milestone", no date becomes the day it was added."""
        if not isinstance(data, dict):
            return data
        data = {k: v for k, v in data.items() if v is not None}
        if not str(data.get("title") or "").strip():
            data["title"] = "Milestone"
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(data.get("day") or "")):
            data["day"] = str(data.get("createdAt") or "")[:10] or "2000-01-01"
        return data


def _milestone_title(v: str) -> str:
    v = " ".join(v.split())
    if not v:
        raise ValueError("Please name the milestone.")
    return v


def _milestone_day(v: str) -> str:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", (v or "").strip()):
        raise ValueError("Please pick a date for the milestone.")
    return v.strip()


class MilestoneIn(ApiModel):
    title: str = Field(max_length=120)
    day: str

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        return _milestone_title(v)

    @field_validator("day")
    @classmethod
    def _day(cls, v: str) -> str:
        return _milestone_day(v)


class MilestoneChange(ApiModel):
    """Only the fields that are sent and not empty change; null never overwrites a value."""

    title: str | None = Field(default=None, max_length=120)
    day: str | None = None
    done: bool | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        return None if v is None else _milestone_title(v)

    @field_validator("day")
    @classmethod
    def _day(cls, v: str | None) -> str | None:
        return None if v is None else _milestone_day(v)


class Overview(ApiModel):
    range: Range
    today: str
    bars: list[Bar]
    insights: list[Insight]
    streak: int
    days: list[dict]
    trophies: list[Trophy]
    milestones: list[Milestone]


class ReportData(ApiModel):
    student: str
    week_start: str
    done: list[str]
    in_progress: list[StepsLeft]
    next_week: list[dict]
    help: list[str]
    wellbeing: dict | None = None
    mentor_name: str | None = None


class ShareIn(ApiModel):
    markdown: str = Field(min_length=1, max_length=20000)
    week_start: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")


class SharedReport(ApiModel):
    id: str
    week_start: str
    sent_at: str
    read_at: str | None = None
    to_name: str
