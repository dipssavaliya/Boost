from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import StreamingResponse

from ..account.service import load_profile
from ..auth import CurrentUser, current_user
from ..files import storage
from ..store import Store, get_store
from .models import AttachIn, Capture, CaptureChange, CaptureDay, CaptureDays, TaskFromCapture
from .service import Captures

router = APIRouter(prefix="/api/captures", tags=["captures"])


def captures_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Captures:
    profile = load_profile(store, user)
    return Captures(store, user.uid, profile.time_zone)


@router.get("", response_model=CaptureDay)
def day(
    day: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"), captures: Captures = Depends(captures_for)
):
    return captures.day(day)


@router.get("/days", response_model=CaptureDays)
def days(
    start: str = Query(pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end: str = Query(pattern=r"^\d{4}-\d{2}-\d{2}$"),
    captures: Captures = Depends(captures_for),
):
    """Days with captures, for the calendar on Context Anchor."""
    return captures.days(start, end)


@router.get("/for-task/{task_id}", response_model=list[Capture])
def for_task(task_id: str, captures: Captures = Depends(captures_for)):
    return captures.for_task(task_id)


@router.post("", response_model=Capture, status_code=201)
async def add(
    kind: str = Form(...),
    note: str | None = Form(default=None, max_length=2000),
    app: str | None = Form(default=None, max_length=80),
    duration: float | None = Form(default=None, ge=0, le=600),
    file: UploadFile | None = File(default=None),
    captures: Captures = Depends(captures_for),
):
    return await captures.add(kind, note, app, duration, file)


@router.patch("/{capture_id}", response_model=Capture)
def change(capture_id: str, data: CaptureChange, captures: Captures = Depends(captures_for)):
    return captures.change(capture_id, data.note)


@router.post("/{capture_id}/task", response_model=Capture)
def make_task(capture_id: str, data: TaskFromCapture, captures: Captures = Depends(captures_for)):
    return captures.make_task(capture_id, data.title)


@router.post("/{capture_id}/attach", response_model=Capture)
def attach(capture_id: str, data: AttachIn, captures: Captures = Depends(captures_for)):
    return captures.attach(capture_id, data.task_id)


@router.delete("/{capture_id}", status_code=204)
def delete(capture_id: str, captures: Captures = Depends(captures_for)):
    captures.delete(capture_id)


@router.post("/{capture_id}/restore", response_model=Capture)
def restore(capture_id: str, captures: Captures = Depends(captures_for)):
    return captures.restore(capture_id)


@router.post("/{capture_id}/transcribe", response_model=Capture)
def transcribe(capture_id: str, captures: Captures = Depends(captures_for)):
    return captures.transcribe(capture_id)


@router.get("/{capture_id}/file")
def file(capture_id: str, captures: Captures = Depends(captures_for)):
    key, mime = captures.file_key(capture_id)
    return StreamingResponse(storage.stream(key), media_type=mime, headers={"Cache-Control": "private, max-age=3600"})
