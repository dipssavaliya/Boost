from typing import Literal

from pydantic import Field, field_validator, model_validator

from ..common.model import ApiModel

FileKind = Literal["routine", "script", "project", "notes", "other"]
SupportArea = Literal[
    "signing-in", "today-tasks", "calendar", "meetings", "writing", "focus", "files", "settings", "other"
]
# How each part of Boost is named in the email to the support team.
AREA_WORDS = {
    "signing-in": "Signing in or my account",
    "today-tasks": "Today, tasks or planning",
    "calendar": "Calendar or calendar connections",
    "meetings": "Meetings and recordings",
    "writing": "Write with Boost",
    "focus": "Focus timer or Capture",
    "files": "My files",
    "settings": "Settings",
    "other": "Something else",
}


def clean_tags(value: str | list[str] | None) -> list[str]:
    if value is None:
        return []
    parts = value.replace(",", " ").split() if isinstance(value, str) else value
    tags: list[str] = []
    for tag in parts:
        tag = tag.strip().lstrip("#").lower()[:30]
        if tag and tag not in tags:
            tags.append(tag)
    return tags[:12]


class MyFile(ApiModel):
    id: str
    name: str
    original: str
    kind: FileKind = "other"
    type_name: str
    ext: str = ""
    size: int = 0
    mime: str | None = None
    tags: list[str] = Field(default_factory=list)
    starred: bool = False
    created_at: str
    updated_at: str

    @model_validator(mode="before")
    @classmethod
    def _fill_gaps(cls, data):
        """A file saved with an empty value still opens, with sensible defaults."""
        if not isinstance(data, dict):
            return data
        data = {k: v for k, v in data.items() if v is not None}
        original = str(data.get("original") or "file")
        data.setdefault("original", original)
        if not str(data.get("name") or "").strip():
            data["name"] = original.rsplit(".", 1)[0] or original
        if data.get("kind") not in ("routine", "script", "project", "notes", "other"):
            data["kind"] = "other"
        data["tags"] = clean_tags(data.get("tags"))
        stamp = data.get("updatedAt") or data.get("createdAt") or ""
        data.setdefault("createdAt", stamp)
        data.setdefault("updatedAt", stamp)
        return data


class FileChange(ApiModel):
    """Only the fields that are sent and not empty change; null never overwrites a value."""

    name: str | None = Field(default=None, max_length=120)
    kind: FileKind | None = None
    tags: list[str] | None = None
    starred: bool | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = " ".join(v.split())
        if not v:
            raise ValueError("Please give the file a name.")
        return v

    @field_validator("tags", mode="before")
    @classmethod
    def _tags(cls, v):
        return None if v is None else clean_tags(v)


class Preview(ApiModel):
    kind: Literal["pdf", "image", "blocks", "table", "none"]
    blocks: list[dict] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)


def _required(value: str, message: str) -> str:
    value = value.strip()
    if not value:
        raise ValueError(message)
    return value


class SupportIn(ApiModel):
    """A problem with Boost itself, for the support team."""

    area: SupportArea = "other"
    summary: str = Field(min_length=1, max_length=120)
    details: str = Field(min_length=1, max_length=3000)
    tried: str | None = Field(default=None, max_length=1500)
    # Filled in by the website when the student agrees: the page they were on and their browser.
    page: str | None = Field(default=None, max_length=300)
    device: str | None = Field(default=None, max_length=400)

    @field_validator("summary")
    @classmethod
    def _summary(cls, v: str) -> str:
        return " ".join(_required(v, "Please say in a few words what isn't working.").split())

    @field_validator("details")
    @classmethod
    def _details(cls, v: str) -> str:
        return _required(v, "Please describe what happened.")

    @field_validator("tried", "page", "device")
    @classmethod
    def _optional(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


class SupportRequest(ApiModel):
    id: str
    reference: str
    area: SupportArea
    summary: str
    details: str
    tried: str | None = None
    status: Literal["sent", "in-progress", "solved"] = "sent"
    # False when Boost couldn't email the support team (email isn't set up on this server).
    emailed: bool | None = None
    created_at: str
