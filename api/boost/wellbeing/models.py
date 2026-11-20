from typing import Literal

from pydantic import Field, field_validator

from ..common.model import ApiModel

Area = Literal["thinking", "feelings", "senses", "everyday", "people", "tiredness", "masking"]
AREAS: list[str] = ["thinking", "feelings", "senses", "everyday", "people", "tiredness", "masking"]
Mood = Literal["great", "good", "okay", "struggling", "overwhelmed"]
MOOD_SCORE = {"great": 4, "good": 3, "okay": 2, "struggling": 1, "overwhelmed": 0}


class CheckinIn(ApiModel):
    """Answers so far (0 = not at all ... 4 = almost all the time). Missing or None means skipped."""

    answers: dict[Area, int | None] = Field(default_factory=dict)
    notes: dict[Area, str | None] = Field(default_factory=dict)
    finished: bool = False

    @field_validator("answers")
    @classmethod
    def _answers(cls, v: dict) -> dict:
        for value in v.values():
            if value is not None and not 0 <= value <= 4:
                raise ValueError("Each answer is a number from 0 to 4.")
        return v

    @field_validator("notes")
    @classmethod
    def _notes(cls, v: dict) -> dict:
        return {k: (n or "").strip()[:1000] or None for k, n in v.items()}


class Checkin(ApiModel):
    day: str
    answers: dict[str, int | None] = Field(default_factory=dict)
    notes: dict[str, str | None] = Field(default_factory=dict)
    finished_at: str | None = None
    updated_at: str | None = None
    # Areas that are higher today than in the last two weeks.
    above_usual: list[str] = Field(default_factory=list)
    # Each area's average over the two weeks before, once there are 3 or more answers (0 to 4).
    usual: dict[str, float] = Field(default_factory=dict)


class MoodIn(ApiModel):
    mood: Mood
    # Leave out for today. An earlier day (within the mood log's 30 days) fills in a day that was missed.
    day: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class MoodEntry(ApiModel):
    id: str
    mood: Mood
    at: str
    day: str
    # Set when today's mood was changed rather than logged for the first time.
    changed: bool = False
    was: Mood | None = None


class ConditionsIn(ApiModel):
    drained: list[str] = Field(default_factory=list, max_length=30)
    helped: list[str] = Field(default_factory=list, max_length=30)


class ConditionOptionIn(ApiModel):
    name: str = Field(min_length=1, max_length=40)
    kind: Literal["drained", "helped"]


class ListsIn(ApiModel):
    helps: list[str] = Field(default_factory=list, max_length=12)
    stresses: list[str] = Field(default_factory=list, max_length=12)

    @field_validator("helps", "stresses")
    @classmethod
    def _clean(cls, v: list[str]) -> list[str]:
        out = []
        for item in v:
            item = " ".join(item.split())[:120]
            if item and item not in out:
                out.append(item)
        return out


class MaskDay(ApiModel):
    day: str
    level: Literal["high", "some", "low"] | None


class Suggestion(ApiModel):
    key: str
    title: str
    detail: str
    link: str


class Suggestions(ApiModel):
    show: bool
    hidden: bool
    reason: str | None = None
    items: list[Suggestion] = Field(default_factory=list)


class ConditionsOut(ApiModel):
    drained_options: list[str]
    helped_options: list[str]
    today: ConditionsIn
    month_drained: tuple[str, int] | None = None
    month_helped: tuple[str, int] | None = None


class Overview(ApiModel):
    today: str
    checkin: Checkin | None
    suggestions: Suggestions
    masking: list[MaskDay]
    masking_streak: int
    masking_note_hidden: bool
    moods: list[MoodEntry]
    mood_pattern: dict | None = None
    conditions: ConditionsOut
    helps: list[str]
    stresses: list[str]
    keep_days: int
