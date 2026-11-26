import contextlib
import os
import tempfile
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import Field

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..common.clock import iso, local_iso, today
from ..common.model import ApiModel
from ..common.secret_text import seal, unseal
from ..errors import AppError, BadRequest
from ..speech import engine
from ..store import Store, get_store
from ..tasks.models import Task, TaskIn
from ..tasks.service import Tasks
from . import service as helper

router = APIRouter(prefix="/api/assist", tags=["assistant"])

VOICE_NOTE_MB = 25
VOICE_TYPES = {".webm", ".weba", ".ogg", ".oga", ".m4a", ".mp4", ".mp3", ".wav", ".aac"}


class Context:
    def __init__(self, store: Store, uid: str, profile: dict):
        self.store = store
        self.uid = uid
        self.profile = profile
        self.mode = helper.mode_for(profile)
        self.tasks = Tasks(store, uid, profile.get("timeZone"))


def context_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Context:
    load_profile(store, user)
    return Context(store, user.uid, store.get(profile_path(user.uid)) or {})


# ---------- status ----------
class Status(ApiModel):
    ai_available: bool
    ai_on: bool
    speech: bool


@router.get("/status", response_model=Status)
def status(ctx: Context = Depends(context_for)):
    return Status(ai_available=helper.ai_available(), ai_on=ctx.mode == "ai", speech=engine.available())


# ---------- Break it down ----------
class BreakdownIn(ApiModel):
    title: str = Field(min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=5000)
    existing: list[str] = Field(default_factory=list, max_length=30)


@router.post("/breakdown")
def breakdown(data: BreakdownIn, ctx: Context = Depends(context_for)):
    return helper.breakdown(data.title, data.notes, data.existing, ctx.mode)


# ---------- Brain dump ----------
class DumpIn(ApiModel):
    text: str = Field(min_length=1, max_length=8000)


class SuggestedTask(ApiModel):
    title: str = Field(min_length=1, max_length=200)
    list: str | None = None
    minutes: int | None = Field(default=None, ge=1, le=480)
    day: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    deadline: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}")
    # A set time on that day (an appointment at 15:00). Without one, the task waits for a free slot that day.
    time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    anytime: bool = False
    note: str | None = None


class ReviseIn(ApiModel):
    tasks: list[SuggestedTask] = Field(max_length=25)
    instruction: str = Field(min_length=1, max_length=500)


class SaveIn(ApiModel):
    tasks: list[SuggestedTask] = Field(min_length=1, max_length=25)


def _dump_context(ctx: Context) -> tuple[dict[str, str], list[dict]]:
    lists = {x.id: x.name for x in ctx.tasks.lists()}
    existing = [{"id": t.id, "title": t.title} for t in ctx.tasks.all() if t.status in ("todo", "doing")]
    return lists, existing


@router.post("/brain-dump")
def brain_dump(data: DumpIn, ctx: Context = Depends(context_for)):
    lists, existing = _dump_context(ctx)
    return helper.brain_dump(data.text, today(ctx.profile.get("timeZone")), lists, existing, ctx.mode)


@router.post("/brain-dump/revise")
def revise(data: ReviseIn, ctx: Context = Depends(context_for)):
    lists, existing = _dump_context(ctx)
    tasks = [t.model_dump(exclude={"note"}) for t in data.tasks]
    return helper.revise_dump(tasks, data.instruction, today(ctx.profile.get("timeZone")), lists, existing, ctx.mode)


@router.post("/brain-dump/save", response_model=list[Task], status_code=201)
def save_dump(data: SaveIn, ctx: Context = Depends(context_for)):
    lists = {x.id for x in ctx.tasks.lists()}
    tz = ctx.profile.get("timeZone")
    created = []
    for t in data.tasks:
        start = None
        if t.day and t.time:
            when, day = "timed", t.day
            start = int(t.time[:2]) * 60 + int(t.time[3:])
        elif t.day:
            when, day = "allDay", t.day
        elif t.anytime:
            when, day = "anytime", None
        else:
            when, day = "inbox", None
        ctx.tasks.refuse_past(when, day, start)
        deadline = None
        if t.deadline:
            deadline = local_iso(t.deadline[:10], t.deadline[11:16], tz)
        created.append(
            ctx.tasks.create(
                TaskIn(
                    title=t.title,
                    list_id=t.list if t.list in lists else None,
                    minutes=t.minutes,
                    when=when,
                    day=day,
                    start_minute=start,
                    deadline=deadline,
                    source="brainDump",
                )
            )
        )
    return created


# ---------- Speak instead of typing ----------
@router.post("/transcribe")
def transcribe(file: UploadFile = File(...), ctx: Context = Depends(context_for)):
    """A short voice note (up to about 10 minutes) turned into text. The audio is deleted straight after."""
    ext = Path(file.filename or "voice.webm").suffix.lower() or ".webm"
    if ext not in VOICE_TYPES:
        raise BadRequest("That recording type can't be used. Try again with the microphone button.", "bad_type")
    handle, path = tempfile.mkstemp(suffix=ext)
    try:
        size = 0
        with os.fdopen(handle, "wb") as out:
            while chunk := file.file.read(1024 * 1024):
                size += len(chunk)
                if size > VOICE_NOTE_MB * 1024 * 1024:
                    raise AppError(413, "too_big", "This voice note is too long. Please keep it under 10 minutes.")
                out.write(chunk)
        result = engine.transcribe(path, batched=False)
        return {"text": " ".join(s.text for s in result.segments).strip(), "seconds": round(result.duration, 1)}
    finally:
        with contextlib.suppress(OSError):
            os.remove(path)


# ---------- Read a photo of notes ----------
PHOTO_MB = 10
PHOTO_TYPES = {"image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"}


@router.post("/read-photo")
def read_photo(
    file: UploadFile = File(...), kind: Literal["notes", "message"] = "notes", ctx: Context = Depends(context_for)
):
    """The text in a photo of notes or a screenshot of a message, for the student to check.

    The picture is only held in memory.
    """
    mime = (file.content_type or "").lower()
    if mime not in PHOTO_TYPES:
        raise BadRequest("Please use a photo (JPG, PNG, WebP or HEIC).", "bad_type")
    data = file.file.read(PHOTO_MB * 1024 * 1024 + 1)
    if len(data) > PHOTO_MB * 1024 * 1024:
        raise AppError(413, "too_big", "This photo is too large. Please use one under 10 MB.")
    try:
        return helper.read_photo(data, mime, ctx.mode, kind)
    finally:
        del data


# ---------- Read several photos and PDFs of notes (brain dump) ----------
NOTE_FILES = 5
NOTE_FILE_MB = 10


class PageRead(ApiModel):
    name: str
    kind: Literal["photo", "pdf"]
    pages: int = 1
    text: str = ""
    lines: int = 0
    read_by: Literal["ai", "pdf"] | None = None
    problem: str | None = None
    code: str | None = None


@router.post("/read-pages", response_model=list[PageRead])
def read_pages(files: list[UploadFile] = File(...), ctx: Context = Depends(context_for)):
    """Photos and PDFs of notes for one brain dump, read together and returned in the same order.

    The files are only held while they are read. A file Boost can't use gets a plain problem of its own,
    and the others are still read.
    """
    if len(files) > NOTE_FILES:
        raise BadRequest("Please pick up to 5 files at a time.", "too_many")
    items: list[dict] = []
    try:
        for upload in files:
            mime = (upload.content_type or "").lower()
            name = (upload.filename or "file")[:120]
            kind = "pdf" if mime == "application/pdf" or name.lower().endswith(".pdf") else "photo"
            item = {"name": name, "kind": kind, "mime": "application/pdf" if kind == "pdf" else mime, "data": b""}
            if kind == "photo" and mime not in PHOTO_TYPES:
                item["code"] = "bad_type"
            else:
                data = upload.file.read(NOTE_FILE_MB * 1024 * 1024 + 1)
                if len(data) > NOTE_FILE_MB * 1024 * 1024:
                    item["code"] = "too_big"
                else:
                    item["data"] = data
            items.append(item)
        return [PageRead(**r) for r in helper.read_pages(items, ctx.mode)]
    finally:
        for item in items:
            item["data"] = b""


# ---------- Write with Boost ----------
class WriteIn(ApiModel):
    mode: Literal["draft", "rewrite", "reply", "ask", "prepare"] = "draft"
    channel: Literal["email", "chat", "text"] = "email"
    audience: str | None = Field(default=None, max_length=80)
    goal: str | None = Field(default=None, max_length=1000)
    tone: Literal["direct", "warm", "friendly", "neutral", "formal", "softer"] | None = "direct"
    tone_words: str | None = Field(default=None, max_length=120)
    length: Literal["short", "medium", "detailed"] | None = "short"
    length_words: str | None = Field(default=None, max_length=80)
    text: str | None = Field(default=None, max_length=6000)
    # Words read from photos and PDFs the student added, as background.
    context: str | None = Field(default=None, max_length=8000)
    previous: str | None = Field(default=None, max_length=6000)
    tweak: (
        Literal["shorter", "even-shorter", "formal", "clearer", "softer", "direct", "warmer", "bullets", "again"] | None
    ) = None
    instruction: str | None = Field(default=None, max_length=500)
    points: list[str] | None = Field(default=None, max_length=12)
    sounds: list[Literal["formal", "softer", "direct", "shorter", "clearer"]] | None = None
    keep_words: bool = True
    answer: Literal["yes", "yes-but", "no", "more-time", "question"] | None = None
    answer_words: str | None = Field(default=None, max_length=300)
    when: str | None = Field(default=None, max_length=120)
    worries: list[str] | None = Field(default=None, max_length=8)


@router.post("/write")
def write(data: WriteIn, ctx: Context = Depends(context_for)):
    if data.mode in ("rewrite", "reply") and not (data.text or "").strip():
        if data.mode == "rewrite":
            raise BadRequest("Please paste your text first.", "no_text")
        raise BadRequest("Please paste the message you got first.", "no_text")
    if data.mode in ("draft", "ask", "prepare") and not (
        (data.goal or "").strip() or (data.instruction or "").strip() or data.points
    ):
        message = {
            "prepare": "Please say what it is about.",
            "draft": "Please say what you want to write.",
        }.get(data.mode, "Please say what you want to happen.")
        raise BadRequest(message, "no_goal")
    body = data.model_dump()
    body["points"] = [" ".join(p.split())[:200] for p in data.points or [] if p.strip()]
    body["worries"] = [" ".join(w.split())[:80] for w in data.worries or [] if w.strip()]
    return helper.write(body, ctx.profile.get("name", ""), ctx.mode)


# ---------- Saved writing: the version the student chose, one per mode ----------
WritingMode = Literal["draft", "rewrite", "reply", "ask", "prepare"]


class WritingIn(ApiModel):
    subject: str | None = Field(default=None, max_length=200)
    text: str = Field(min_length=1, max_length=8000)
    audience: str | None = Field(default=None, max_length=80)


class Writing(WritingIn):
    mode: WritingMode
    saved_at: str


def _writing_path(ctx: Context, mode: str) -> str:
    return f"users/{ctx.uid}/drafts/{mode}"


def _writing(doc: dict) -> Writing:
    return Writing(
        mode=doc["id"],
        subject=unseal(doc.get("subject")),
        text=unseal(doc.get("text")) or "",
        audience=doc.get("audience"),
        saved_at=doc.get("savedAt", ""),
    )


@router.get("/drafts/{mode}", response_model=Writing | None)
def saved_writing(mode: WritingMode, ctx: Context = Depends(context_for)):
    doc = ctx.store.get(_writing_path(ctx, mode))
    return _writing(doc) if doc else None


@router.put("/drafts/{mode}", response_model=Writing)
def save_writing(mode: WritingMode, data: WritingIn, ctx: Context = Depends(context_for)):
    doc = ctx.store.set(
        _writing_path(ctx, mode),
        {
            "subject": seal(data.subject) if data.subject else None,
            "text": seal(data.text),
            "audience": data.audience,
            "savedAt": iso(),
        },
    )
    return _writing(doc)


@router.delete("/drafts/{mode}", status_code=204)
def forget_writing(mode: WritingMode, ctx: Context = Depends(context_for)):
    ctx.store.delete(_writing_path(ctx, mode))
