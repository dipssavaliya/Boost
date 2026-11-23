from typing import Literal

from pydantic import Field

from ..common.model import ApiModel

MeetingStatus = Literal["uploading", "uploaded", "transcribing", "paused", "notes", "ready", "failed"]
ToneLabel = Literal["directive", "constructive", "joking", "supportive", "information"]


class Tone(ApiModel):
    label: ToneLabel
    sure: bool = False
    why: str = ""


class Paragraph(ApiModel):
    id: str
    start: float
    end: float
    text: str
    speaker: str | None = None
    tone: Tone | None = None


class ActionItem(ApiModel):
    id: str
    text: str
    owner: str | None = None
    due: str | None = None
    status: Literal["todo", "doing", "done"] = "todo"
    task_id: str | None = None


class Options(ApiModel):
    notes: bool = True
    tone: bool = True
    keep_audio: bool = False


class MeetingSummary(ApiModel):
    id: str
    title: str
    # What the meeting was about, in the student's words. Optional; searched with the title.
    description: str | None = None
    date: str
    status: MeetingStatus
    progress: int = 0
    # The student pressed Pause; Boost stops after the piece it is on.
    pause_requested: bool = False
    # Where a paused recording carries on from, in seconds.
    resume_from: float | None = None
    error: str | None = None
    duration_sec: float | None = None
    people_count: int | None = None
    action_count: int = 0
    actions_for_you: int = 0
    audio_kept: bool = False
    started_at: str | None = None
    ready_at: str | None = None
    created_at: str


class Meeting(MeetingSummary):
    options: Options = Options()
    file_name: str | None = None
    language: str | None = None
    summary: list[str] = Field(default_factory=list)
    paragraphs: list[Paragraph] = Field(default_factory=list)
    actions: list[ActionItem] = Field(default_factory=list)
    made_by: Literal["ai", "rules"] | None = None
    tone_available: bool = False


class MeetingChange(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    summary: list[str] | None = Field(default=None, max_length=20)


class ActionIn(ApiModel):
    text: str = Field(min_length=1, max_length=300)
    owner: str | None = Field(default=None, max_length=60)
    due: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class ActionChange(ApiModel):
    text: str | None = Field(default=None, min_length=1, max_length=300)
    owner: str | None = Field(default=None, max_length=60)
    due: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    status: Literal["todo", "doing", "done"] | None = None


class ToTasksIn(ApiModel):
    ids: list[str] = Field(min_length=1, max_length=30)


class SpeakerIn(ApiModel):
    speaker: str | None = Field(default=None, max_length=40)
    same_voice: bool = False
