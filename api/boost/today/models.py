from typing import Literal

from pydantic import Field

from ..common.model import ApiModel
from ..common.notices import NoticeText

BodyKind = Literal["water", "eat", "move", "bathroom", "rest"]


class Review(ApiModel):
    hidden: bool
    yesterday: str
    yesterday_done: int
    focus_minutes: int
    moved_count: int
    # "One thing to get ready for tomorrow" from last evening's review.
    note: str | None = None


class BodyCard(ApiModel):
    kind: BodyKind
    state: Literal["due", "logged", "snoozed"]
    logged_at: str | None = None
    log_id: str | None = None
    next_at: str | None = None
    snoozed_until: str | None = None


class CheckinCard(ApiModel):
    show: bool
    done: bool


class CaptureLine(ApiModel):
    id: str
    minute: int
    kind: str
    label: str
    # What the label is made of, so the screen can say it in the reader's language.
    note: str | None = None
    seconds: int | None = None


class NoticeLine(ApiModel):
    id: str
    title: str
    detail: str | None = None
    link: str | None = None
    link_label: str | None = None
    read: bool
    text: NoticeText | None = None


class TodayInfo(ApiModel):
    day: str
    review: Review
    body: BodyCard | None = None
    checkin: CheckinCard
    captures: list[CaptureLine]
    notices: list[NoticeLine]
    unread: int
    cards: dict


class SnoozeIn(ApiModel):
    minutes: int = Field(default=15, ge=5, le=120)


class LogResult(ApiModel):
    id: str
    kind: BodyKind
    at: str
