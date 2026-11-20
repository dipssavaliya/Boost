from typing import Literal

from pydantic import Field

from ..common.model import ApiModel
from ..tasks.models import Difficulty, Task

SuggestionKind = Literal["mentor", "boost"]
SuggestionStatus = Literal["open", "added", "notNow", "declined"]


class Suggestion(ApiModel):
    id: str
    kind: SuggestionKind
    title: str
    detail: str | None = None
    from_name: str | None = None
    list_id: str | None = None
    minutes: int | None = None
    difficulty: Difficulty | None = None
    day: str | None = None
    reason: str | None = None
    status: SuggestionStatus = "open"
    task_id: str | None = None
    created_at: str


class SuggestionIn(ApiModel):
    """A mentor suggests a task to an intern. It only joins their tasks if they add it."""

    student_id: str
    title: str = Field(min_length=1, max_length=200)
    detail: str | None = Field(default=None, max_length=500)
    list_id: str | None = None
    minutes: int | None = Field(default=None, ge=1, le=480)
    day: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class Answer(ApiModel):
    suggestion: Suggestion
    task: Task | None = None
