from typing import Literal

from pydantic import Field, field_validator

from ..common.model import ApiModel
from ..tasks.models import Colour, Difficulty, Priority, StepIn, Task, TaskBase

Kind = Literal["template", "routine"]
TemplateWhen = Literal["timed", "allDay", "anytime"]


class TemplateStep(ApiModel):
    id: str
    title: str
    minutes: int | None = None
    difficulty: Difficulty | None = None


class TemplateFields(ApiModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=5000)
    list_id: str | None = None
    colour: Colour | None = None
    icon: str | None = Field(default=None, max_length=30)
    tags: list[str] | None = None
    priority: Priority | None = None
    difficulty: Difficulty | None = None
    when: TemplateWhen | None = None
    # 0 = Monday ... 6 = Sunday. Empty means any day.
    weekdays: list[int] | None = None
    start_minute: int | None = Field(default=None, ge=0, le=24 * 60 - 1)
    minutes: int | None = Field(default=None, ge=1, le=12 * 60)
    # On: a copy adds itself the evening before each of those days.
    repeat: bool | None = None
    # A time on the same day, e.g. 15:00 for "Fridays at 3:00 pm".
    deadline_minute: int | None = Field(default=None, ge=0, le=24 * 60 - 1)
    reminders: list[int] | None = None
    email_reminders: bool | None = None
    steps: list[StepIn] | None = Field(default=None, max_length=30)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = " ".join(v.split())
        if not v:
            raise ValueError("Please give it a name.")
        return v

    @field_validator("weekdays")
    @classmethod
    def _days(cls, v: list[int] | None) -> list[int] | None:
        return None if v is None else sorted({d for d in v if 0 <= d <= 6})

    # Same clean-up rules as tasks.
    _tags = field_validator("tags")(TaskBase._tags.__func__)
    _reminders = field_validator("reminders")(TaskBase._reminders.__func__)


class TemplateIn(TemplateFields):
    kind: Kind = "template"
    name: str = Field(min_length=1, max_length=200)


class TemplateChange(TemplateFields):
    pass


class Template(ApiModel):
    id: str
    kind: Kind
    name: str
    notes: str | None = None
    list_id: str | None = None
    colour: Colour | None = None
    icon: str | None = None
    tags: list[str] = Field(default_factory=list)
    priority: Priority = "medium"
    difficulty: Difficulty | None = None
    when: TemplateWhen = "timed"
    weekdays: list[int] = Field(default_factory=list)
    start_minute: int | None = None
    minutes: int | None = None
    repeat: bool = False
    deadline_minute: int | None = None
    reminders: list[int] = Field(default_factory=list)
    email_reminders: bool = False
    steps: list[TemplateStep] = Field(default_factory=list)
    last_made_for: str | None = None
    created_at: str
    updated_at: str


class UseIn(ApiModel):
    day: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class Made(ApiModel):
    template: Template
    task: Task
