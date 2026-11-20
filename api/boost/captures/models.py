from typing import Literal

from pydantic import Field

from ..common.model import ApiModel

CaptureKind = Literal["text", "screenshot", "audio", "video"]


class Capture(ApiModel):
    id: str
    kind: CaptureKind
    note: str | None = None
    app: str | None = None
    day: str
    minute: int
    has_file: bool = False
    mime: str | None = None
    duration_sec: float | None = None
    transcript: str | None = None
    transcribing: bool = False
    # Writing it down didn't work (or took far too long): it still plays, and can be tried again.
    transcribe_failed: bool = False
    task_id: str | None = None
    task_title: str | None = None
    # "made": a task was made from it. "added": it was added to a task that already existed.
    task_how: Literal["made", "added"] | None = None
    # The task whose focus timer was counting when it was captured.
    focus_task_id: str | None = None
    focus_title: str | None = None
    created_at: str


class CaptureDay(ApiModel):
    day: str
    today: str
    captures: list[Capture]
    earlier_day: str | None = None
    later_day: str | None = None


class CaptureDayCount(ApiModel):
    day: str
    count: int


class CaptureDays(ApiModel):
    start: str
    end: str
    today: str
    days: list[CaptureDayCount]


class AttachIn(ApiModel):
    task_id: str = Field(min_length=1, max_length=80)


class CaptureChange(ApiModel):
    note: str | None = Field(default=None, max_length=2000)


class TaskFromCapture(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
