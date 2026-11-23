from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from fastapi.responses import Response
from pydantic import Field

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..common.clock import today
from ..common.model import ApiModel
from ..store import Store, get_store
from ..tasks.service import Tasks
from .models import ActionChange, ActionIn, Meeting, MeetingChange, MeetingSummary, SpeakerIn, ToTasksIn
from .service import Meetings

router = APIRouter(prefix="/api/meetings", tags=["meetings"])


def meetings_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Meetings:
    load_profile(store, user)
    return Meetings(store, user.uid, store.get(profile_path(user.uid)) or {})


def tasks_of(meetings: Meetings) -> Tasks:
    return Tasks(meetings.store, meetings.uid, meetings.profile.get("timeZone"))


@router.get("", response_model=list[MeetingSummary])
def list_meetings(q: str | None = None, meetings: Meetings = Depends(meetings_for)):
    return meetings.search(q)


@router.post("", response_model=Meeting, status_code=201)
async def upload(
    file: UploadFile = File(...),
    title: str = Form(default="Meeting", max_length=200),
    description: str | None = Form(default=None, max_length=1000),
    date: str | None = Form(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    notes: bool = Form(default=True),
    tone: bool = Form(default=True),
    keep_audio: bool = Form(default=False, alias="keepAudio"),
    consent: bool = Form(default=False),
    meetings: Meetings = Depends(meetings_for),
):
    day = date or today(meetings.profile.get("timeZone")).isoformat()
    return await meetings.upload(file, title, day, notes, tone, keep_audio, consent, description)


class UploadIn(ApiModel):
    """Step 1 of sending a recording: what it is. The file itself goes to the address that comes back."""

    file_name: str = Field(min_length=1, max_length=255)
    size: int = Field(ge=0)
    content_type: str = Field(default="application/octet-stream", max_length=100)
    title: str = Field(default="Meeting", max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    notes: bool = True
    tone: bool = True
    keep_audio: bool = False
    consent: bool = False


class UploadTarget(ApiModel):
    url: str
    method: str
    headers: dict[str, str]
    direct: bool


class UploadStart(ApiModel):
    meeting: Meeting
    upload: UploadTarget


@router.post("/uploads", response_model=UploadStart, status_code=201)
def start_upload(data: UploadIn, meetings: Meetings = Depends(meetings_for)):
    day = data.date or today(meetings.profile.get("timeZone")).isoformat()
    options = {"notes": data.notes, "tone": data.tone, "keepAudio": data.keep_audio}
    content_type = data.content_type if "/" in data.content_type else "application/octet-stream"
    meeting, target = meetings.start_upload(
        data.file_name, data.size, content_type, data.title, day, options, data.consent, data.description
    )
    return UploadStart(meeting=meeting, upload=UploadTarget(**target))


@router.put("/{meeting_id}/file", status_code=204)
async def receive_file(meeting_id: str, request: Request, meetings: Meetings = Depends(meetings_for)):
    await meetings.receive_file(meeting_id, request.stream(), request.headers.get("content-type"))


@router.post("/{meeting_id}/uploaded", response_model=Meeting)
def finish_upload(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    return meetings.finish_upload(meeting_id)


@router.get("/{meeting_id}", response_model=Meeting)
def get_meeting(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    return meetings.get(meeting_id)


@router.patch("/{meeting_id}", response_model=Meeting)
def change_meeting(meeting_id: str, change: MeetingChange, meetings: Meetings = Depends(meetings_for)):
    return meetings.change(meeting_id, change.to_doc(exclude_unset=True))


@router.delete("/{meeting_id}", status_code=204)
def delete_meeting(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    meetings.delete(meeting_id)


@router.post("/{meeting_id}/retry", response_model=Meeting)
def retry(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    return meetings.retry(meeting_id)


@router.post("/{meeting_id}/pause", response_model=Meeting)
def pause(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    return meetings.pause(meeting_id)


@router.post("/{meeting_id}/resume", response_model=Meeting)
def resume(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    return meetings.resume(meeting_id)


@router.post("/{meeting_id}/notes", response_model=Meeting)
def remake_notes(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    return meetings.remake_notes(meeting_id)


@router.delete("/{meeting_id}/audio", response_model=Meeting)
def delete_audio(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    return meetings.delete_audio(meeting_id)


@router.put("/{meeting_id}/paragraphs/{paragraph_id}/speaker", response_model=Meeting)
def name_speaker(meeting_id: str, paragraph_id: str, data: SpeakerIn, meetings: Meetings = Depends(meetings_for)):
    return meetings.name_speaker(meeting_id, paragraph_id, data.speaker, data.same_voice)


@router.post("/{meeting_id}/actions", response_model=Meeting, status_code=201)
def add_action(meeting_id: str, item: ActionIn, meetings: Meetings = Depends(meetings_for)):
    return meetings.add_action(meeting_id, item)


@router.patch("/{meeting_id}/actions/{action_id}", response_model=Meeting)
def change_action(meeting_id: str, action_id: str, change: ActionChange, meetings: Meetings = Depends(meetings_for)):
    return meetings.change_action(meeting_id, action_id, change)


@router.delete("/{meeting_id}/actions/{action_id}", response_model=Meeting)
def remove_action(meeting_id: str, action_id: str, meetings: Meetings = Depends(meetings_for)):
    return meetings.remove_action(meeting_id, action_id)


@router.post("/{meeting_id}/to-tasks", response_model=Meeting)
def to_tasks(meeting_id: str, data: ToTasksIn, meetings: Meetings = Depends(meetings_for)):
    return meetings.to_tasks(meeting_id, data.ids, tasks_of(meetings))


@router.get("/{meeting_id}/export")
def export(meeting_id: str, meetings: Meetings = Depends(meetings_for)):
    name, text = meetings.export(meeting_id)
    return Response(
        text,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )
