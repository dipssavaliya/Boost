from typing import Literal

from pydantic import Field, field_validator

from ..common.clock import is_valid_zone
from ..common.model import ApiModel

Role = Literal["student", "mentor"]
Accent = Literal["teal", "blue", "purple", "green", "orange", "slate", "navy", "ocean"]
AppIcon = Literal["navy", "ocean", "oceanSoft", "night", "paper", "sunrise"]
Font = Literal["atkinson", "lexend", "opendyslexic", "device"]
Language = Literal["en", "fr"]
Sound = Literal["none", "soft-chime", "gentle-bell", "wood-block", "two-notes", "rising"]

TIME_PATTERN = r"^([01]\d|2[0-3]):[0-5]\d$"


class Preferences(ApiModel):
    """Comfort settings. They follow the student to every device."""

    theme: Literal["system", "light", "dark"] = "system"
    accent: Accent = "teal"
    text_size: int = Field(default=100, ge=90, le=150)
    high_contrast: bool = False
    reduce_motion: bool = False
    font: Font = "atkinson"
    relaxed_spacing: bool = False
    fewer_things: bool = False
    app_icon: AppIcon = "navy"
    language: Language = "en"
    capture_key: Literal["ctrl+shift+space", "ctrl+alt+space", "ctrl+shift+k"] = "ctrl+shift+space"


class Sounds(ApiModel):
    notification: Sound = "soft-chime"
    task_done: Sound = "none"
    timer_end: Sound = "gentle-bell"
    volume: int = Field(default=40, ge=0, le=100)


class EveryReminder(ApiModel):
    on: bool = True
    every: int = Field(default=60, ge=15, le=240)


class MealReminder(ApiModel):
    on: bool = True
    times: list[str] = Field(default_factory=lambda: ["12:00", "15:30"], max_length=4)

    @field_validator("times")
    @classmethod
    def _times(cls, value: list[str]) -> list[str]:
        import re

        clean = sorted({t for t in value if re.match(TIME_PATTERN, t)})
        return clean


class BodyReminders(ApiModel):
    """Gentle cards about water, food, movement and rest. Ignoring them is always fine."""

    water: EveryReminder = EveryReminder(on=True, every=60)
    eat: MealReminder = MealReminder()
    move: EveryReminder = EveryReminder(on=True, every=90)
    bathroom: EveryReminder = EveryReminder(on=False, every=120)
    rest: EveryReminder = EveryReminder(on=True, every=90)
    quiet_during_focus: bool = True
    active_from: str = Field(default="09:00", pattern=TIME_PATTERN)
    active_to: str = Field(default="17:00", pattern=TIME_PATTERN)
    # 0 = Monday ... 6 = Sunday
    days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])

    @field_validator("days")
    @classmethod
    def _days(cls, value: list[int]) -> list[int]:
        return sorted({d for d in value if 0 <= d <= 6})


class NotificationSettings(ApiModel):
    deadlines: bool = True
    heads_up: bool = True
    meeting_notes: bool = True
    checkin: bool = False
    mentor: bool = True
    email: bool = False
    quiet_from: str = Field(default="18:00", pattern=TIME_PATTERN)
    quiet_to: str = Field(default="08:00", pattern=TIME_PATTERN)
    quiet_weekends: bool = True


class Privacy(ApiModel):
    checkins_days: Literal[30, 90, 180, 365] = 90
    transcripts_days: Literal[7, 30, 90, 365] = 30
    captures_days: Literal[7, 30, 90] = 30


class FocusSettings(ApiModel):
    """How the focus timer behaves."""

    auto_start: bool = True  # a planned task's timer starts by itself at its time
    auto_next: bool = True  # after a break, the next task starts by itself
    heads_up: int = Field(default=5, ge=0, le=15)  # minutes of warning before the next task
    floating: bool = False  # small timer in its own window, above other windows


class TodayCards(ApiModel):
    """Cards the student chose to stop seeing on Today."""

    water: bool = True
    checkin: bool = True
    captures: bool = True
    notices: bool = True


class Profile(ApiModel):
    id: str
    name: str
    email: str
    role: Role = "student"
    job_title: str | None = None
    time_zone: str = "America/Toronto"
    welcome_done: bool = False
    tour_done: bool = False  # finished or turned down the tour of the screens
    preferences: Preferences = Preferences()
    sounds: Sounds = Sounds()
    body_reminders: BodyReminders = BodyReminders()
    notifications: NotificationSettings = NotificationSettings()
    privacy: Privacy = Privacy()
    today_cards: TodayCards = TodayCards()
    focus: FocusSettings = FocusSettings()
    # The student agreed to send text to the outside AI service (see Settings, Privacy).
    ai_helper: bool = False
    ai_helper_changed_at: str | None = None
    password_changed_at: str | None = None
    # How a mentor account was confirmed: "code" (Sapphire's mentor code) or "invite" (an intern asked them).
    mentor_verified: str | None = None
    mentor: "MentorSummary | None" = None
    created_at: str


class MentorSummary(ApiModel):
    id: str
    name: str
    email: str | None = None


class ProfileChange(ApiModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    job_title: str | None = Field(default=None, max_length=60)
    time_zone: str | None = None
    role: Role | None = None
    # Needed when someone changes their role to mentor: the code Sapphire gave them.
    mentor_code: str | None = Field(default=None, max_length=64)
    ai_helper: bool | None = None

    @field_validator("name")
    @classmethod
    def _trim(cls, value: str | None) -> str | None:
        if value is None:
            return value
        value = value.strip()
        if not value:
            raise ValueError("Please enter a name.")
        return value

    @field_validator("time_zone")
    @classmethod
    def _zone(cls, value: str | None) -> str | None:
        if value is not None and not is_valid_zone(value):
            raise ValueError("Pick a time zone from the list.")
        return value


class MentorStart(ApiModel):
    """A new account made as a mentor or manager. The code is the intern's code or Sapphire's mentor code;
    none is needed when an intern invited this email address."""

    code: str | None = Field(default=None, max_length=64)


class TodayCardsChange(ApiModel):
    water: bool | None = None
    checkin: bool | None = None
    captures: bool | None = None
    notices: bool | None = None


class Device(ApiModel):
    id: str
    label: str
    last_seen: str
    created_at: str
    current: bool = False


class DeviceIn(ApiModel):
    label: str = Field(min_length=1, max_length=60)


Profile.model_rebuild()
