"""Meetings: upload a recording, turn it into a transcript, then notes, action items and tone labels."""

import contextlib
import logging
import os
import shutil
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path

from fastapi import UploadFile

from ..assistant import service as helper
from ..assistant.gemini import AssistantUnavailable
from ..common import cloud_jobs
from ..common.clock import iso, local_iso, now, parse_iso, today
from ..common.notices import add_notice
from ..config import get_settings
from ..errors import AppError, BadRequest, NotFound
from ..files import storage
from ..speech import engine
from ..store import Store
from ..tasks.models import TaskIn
from ..tasks.service import Tasks
from .models import ActionChange, ActionIn, ActionItem, Meeting, MeetingSummary

log = logging.getLogger("boost.meetings")

ALLOWED = {".mp3", ".m4a", ".wav", ".mp4", ".webm", ".ogg", ".oga", ".aac", ".mov", ".mpeg", ".mpga", ".weba"}
WORKING = ("uploaded", "transcribing", "notes")
# While turning speech into text, Boost looks this often (in seconds) to see whether Pause was pressed.
PAUSE_CHECK_SECONDS = 10
# A recording the browser started sending but never finished is cleared after this long.
UPLOAD_GIVE_UP = timedelta(hours=12)

# One recording at a time: speech to text uses the whole processor.
_speech_jobs = ThreadPoolExecutor(max_workers=1, thread_name_prefix="speech")
# Notes only call the AI service, so they don't need to wait behind a long recording.
_notes_jobs = ThreadPoolExecutor(max_workers=2, thread_name_prefix="notes")
_running: set[str] = set()


def submit(kind: str, fn, *args) -> None:
    """Runs a job in the background. Tests replace this to run jobs straight away."""
    (_speech_jobs if kind == "speech" else _notes_jobs).submit(fn, *args)


def meeting_path(uid: str, meeting_id: str) -> str:
    return f"users/{uid}/meetings/{meeting_id}"


class Meetings:
    def __init__(self, store: Store, uid: str, profile: dict):
        self.store = store
        self.uid = uid
        self.profile = profile
        self.settings = get_settings()

    def _path(self, meeting_id: str) -> str:
        return meeting_path(self.uid, meeting_id)

    def _doc(self, meeting_id: str) -> dict:
        doc = self.store.get(self._path(meeting_id))
        if doc is None:
            raise NotFound("meeting")
        return self._check_stalled(doc)

    def _check_stalled(self, doc: dict) -> dict:
        """If the server restarted while working on a recording, say so instead of waiting forever."""
        changed = parse_iso(doc.get("updatedAt") or iso())
        if doc.get("status") == "uploading" and changed < now() - UPLOAD_GIVE_UP:
            _remove(doc.get("audioPath"))
            return (
                self.store.update(
                    self._path(doc["id"]),
                    {
                        "status": "failed",
                        "audioPath": None,
                        "error": "The upload didn't finish. Please upload the recording again.",
                    },
                )
                or doc
            )
        # A Cloud Run Job reports progress every few minutes; a thread in this server is tracked directly.
        in_job = self.settings.meeting_runner == "cloud-run-job"
        stuck = changed < now() - timedelta(minutes=60 if in_job else 10)
        if doc.get("status") in WORKING and (in_job or doc["id"] not in _running) and stuck:
            doc = (
                self.store.update(
                    self._path(doc["id"]),
                    {
                        "status": "failed",
                        "error": "Boost stopped before it finished (the server was restarted). Press Try again.",
                    },
                )
                or doc
            )
        return doc

    def _extra(self, doc: dict) -> dict:
        actions = doc.get("actions", [])
        return {
            "actionCount": len(actions),
            "actionsForYou": sum(1 for a in actions if (a.get("owner") or "").lower() == "you"),
            "audioKept": bool(doc.get("audioPath")) and doc.get("status") != "uploading",
        }

    def summary(self, doc: dict) -> MeetingSummary:
        return MeetingSummary.model_validate({**doc, **self._extra(doc)})

    def full(self, doc: dict) -> Meeting:
        return Meeting.model_validate(
            {**doc, **self._extra(doc), "toneAvailable": helper.mode_for(self.profile) == "ai"}
        )

    # ---------- reading ----------
    def search(self, q: str | None = None) -> list[MeetingSummary]:
        docs = [self._check_stalled(d) for d in self.store.query(f"users/{self.uid}/meetings")]
        if q and q.strip():
            words = q.lower().split()

            def text_of(d: dict) -> str:
                parts = [
                    d.get("title", ""),
                    d.get("description") or "",
                    *d.get("summary", []),
                    *(a.get("text", "") for a in d.get("actions", [])),
                    *(p.get("text", "") for p in d.get("paragraphs", [])),
                ]
                return " ".join(parts).lower()

            docs = [d for d in docs if all(w in text_of(d) for w in words)]
        docs.sort(key=lambda d: (d.get("date", ""), d.get("createdAt", "")), reverse=True)
        return [self.summary(d) for d in docs]

    def get(self, meeting_id: str) -> Meeting:
        return self.full(self._doc(meeting_id))

    # ---------- upload ----------
    def _check_new(self, file_name: str, consent: bool) -> str:
        if not consent:
            raise BadRequest("Please confirm that everyone in the meeting agreed to be recorded.", "no_consent")
        ext = Path(file_name or "").suffix.lower()
        if ext not in ALLOWED:
            raise BadRequest(
                "That file type can't be used. Please choose an MP3, M4A, WAV, MP4 or WebM recording.", "bad_type"
            )
        return ext

    def _too_big(self) -> AppError:
        return AppError(
            413,
            "too_big",
            f"This file is bigger than {self.settings.max_upload_mb} MB. "
            "Try a shorter recording, or an audio-only file (MP3 or M4A).",
        )

    def _new_doc(
        self,
        meeting_id: str,
        key: str,
        file_name: str,
        size: int,
        title: str,
        day: str,
        options: dict,
        status: str,
        description: str | None = None,
    ) -> dict:
        stamp = iso()
        return self.store.set(
            self._path(meeting_id),
            {
                "title": " ".join(title.split())[:120] or "Meeting",
                "description": _clean_description(description),
                "date": day,
                "status": status,
                "progress": 0,
                "error": None,
                "options": options,
                "audioPath": key,
                "fileName": Path(file_name or "").name[:200],
                "size": size,
                "durationSec": None,
                "language": None,
                "peopleCount": None,
                "summary": [],
                "paragraphs": [],
                "actions": [],
                "madeBy": None,
                "consentAt": stamp,
                "startedAt": None,
                "readyAt": None,
                "createdAt": stamp,
                "updatedAt": stamp,
            },
        )

    async def upload(
        self,
        file: UploadFile,
        title: str,
        day: str,
        notes: bool,
        tone: bool,
        keep_audio: bool,
        consent: bool,
        description: str | None = None,
    ) -> Meeting:
        """The whole recording in one request (fine for files up to a few tens of MB)."""
        self._check_new(file.filename or "", consent)
        meeting_id = self.store.new_id()
        try:
            key, size = await storage.save_upload(self.uid, "meetings", meeting_id, file, self.settings.max_upload_mb)
        except storage.TooBig as exc:
            raise self._too_big() from exc
        except BadRequest as exc:
            raise BadRequest("This file is empty. Please choose the recording again.", "empty") from exc
        options = {"notes": notes, "tone": tone, "keepAudio": keep_audio}
        doc = self._new_doc(meeting_id, key, file.filename or "", size, title, day, options, "uploaded", description)
        self._start(meeting_id)
        return self.full(doc)

    def start_upload(
        self,
        file_name: str,
        size: int,
        content_type: str,
        title: str,
        day: str,
        options: dict,
        consent: bool,
        description: str | None = None,
    ) -> tuple[Meeting, dict]:
        """Step 1 of sending a recording in its own request (any size): where to send it.

        With a Cloud Storage bucket, the browser sends the file straight to the bucket, so big
        recordings never pass through the web server. Without one, it goes to this server.
        """
        ext = self._check_new(file_name, consent)
        if size <= 0:
            raise BadRequest("This file is empty. Please choose the recording again.", "empty")
        if size > self.settings.max_upload_mb * 1024 * 1024:
            raise self._too_big()
        meeting_id = self.store.new_id()
        key = storage.make_key(self.uid, "meetings", meeting_id, ext)
        doc = self._new_doc(meeting_id, key, file_name, size, title, day, options, "uploading", description)
        if storage.in_bucket():
            target = {
                "url": storage.upload_url(key, content_type),
                "method": "PUT",
                "headers": {"Content-Type": content_type},
                "direct": True,
            }
        else:
            target = {
                "url": f"/api/meetings/{meeting_id}/file",
                "method": "PUT",
                "headers": {"Content-Type": content_type},
                "direct": False,
            }
        return self.full(doc), target

    async def receive_file(self, meeting_id: str, chunks, content_type: str | None) -> None:
        """Step 2 when there is no bucket: the file itself, read as it arrives."""
        doc = self._doc(meeting_id)
        if doc.get("status") != "uploading":
            raise BadRequest("This recording was already sent.")
        try:
            await storage.save_stream(doc["audioPath"], chunks, self.settings.max_upload_mb, content_type)
        except storage.TooBig as exc:
            raise self._too_big() from exc

    def finish_upload(self, meeting_id: str) -> Meeting:
        """Step 3: the file has arrived, so start working on it."""
        doc = self._doc(meeting_id)
        if doc.get("status") != "uploading":
            return self.full(doc)
        size = storage.size_of(doc["audioPath"])
        if not size:
            raise BadRequest("The recording didn't arrive. Please try the upload again.", "not_uploaded")
        if size > self.settings.max_upload_mb * 1024 * 1024:
            _remove(doc["audioPath"])
            self.store.delete(self._path(meeting_id))
            raise self._too_big()
        self.store.update(self._path(meeting_id), {"status": "uploaded", "size": size, "updatedAt": iso()})
        self._start(meeting_id)
        return self.get(meeting_id)

    def _start(self, meeting_id: str, notes_only: bool = False) -> None:
        if self.settings.meeting_runner == "cloud-run-job":
            try:
                cloud_jobs.run(["meeting", self.uid, meeting_id, *(["--notes-only"] if notes_only else [])])
            except AppError as exc:
                _failed(self.store, self._path(meeting_id), exc.message)
            return
        _running.add(meeting_id)
        submit("notes" if notes_only else "speech", process, self.store, self.uid, meeting_id, self.profile, notes_only)

    def retry(self, meeting_id: str) -> Meeting:
        """Runs the whole thing again from the recording."""
        doc = self._doc(meeting_id)
        if doc.get("status") in WORKING:
            raise BadRequest("Boost is still working on this recording.")
        if not _audio_exists(doc.get("audioPath")):
            if doc.get("paragraphs"):
                return self.remake_notes(meeting_id)
            raise BadRequest("The recording was deleted, so it can't be run again. Please upload it again.", "no_audio")
        self.store.update(
            self._path(meeting_id),
            {
                "status": "uploaded",
                "progress": 0,
                "error": None,
                "pauseRequested": False,
                "partial": None,
                "resumeFrom": None,
                "updatedAt": iso(),
            },
        )
        self._start(meeting_id)
        return self.get(meeting_id)

    def pause(self, meeting_id: str) -> Meeting:
        """Stops turning speech into text after the piece Boost is on. What is done so far is kept."""
        doc = self._doc(meeting_id)
        if doc.get("status") == "paused":
            return self.full(doc)
        if doc.get("status") not in ("uploaded", "transcribing"):
            raise BadRequest("Only a recording that is being turned into text can be paused.", "not_pausable")
        self.store.update(self._path(meeting_id), {"pauseRequested": True})
        return self.get(meeting_id)

    def resume(self, meeting_id: str) -> Meeting:
        """Carries on from where a paused recording stopped."""
        doc = self._doc(meeting_id)
        if doc.get("status") in WORKING:
            if doc.get("pauseRequested"):  # changed their mind before it stopped
                self.store.update(self._path(meeting_id), {"pauseRequested": False})
            return self.get(meeting_id)
        if doc.get("status") != "paused":
            raise BadRequest("This recording isn't paused.", "not_paused")
        if not _audio_exists(doc.get("audioPath")):
            raise BadRequest("The recording was deleted, so it can't carry on. Please upload it again.", "no_audio")
        self.store.update(
            self._path(meeting_id),
            {"status": "uploaded", "pauseRequested": False, "error": None, "updatedAt": iso()},
        )
        self._start(meeting_id)
        return self.get(meeting_id)

    def remake_notes(self, meeting_id: str) -> Meeting:
        """Makes the summary, action items and tone labels again from the transcript (no new speech to text)."""
        doc = self._doc(meeting_id)
        if doc.get("status") in WORKING:
            raise BadRequest("Boost is still working on this recording.")
        if not doc.get("paragraphs"):
            raise BadRequest("There is no transcript yet. Press Try again to run the recording again.")
        changes = {"status": "notes", "error": None, "updatedAt": iso()}
        if helper.mode_for(self.profile) == "ai":
            # Making the notes again is how tone labels are added later (for example after the
            # AI helper was turned on), so ask for them this time even if they were off at upload.
            changes["options"] = {**doc.get("options", {}), "tone": True}
        self.store.update(self._path(meeting_id), changes)
        self._start(meeting_id, notes_only=True)
        return self.get(meeting_id)

    # ---------- editing ----------
    def change(self, meeting_id: str, changes: dict) -> Meeting:
        self._doc(meeting_id)
        if "title" in changes:
            title = " ".join((changes["title"] or "").split())
            if not title:
                raise BadRequest("Please give the meeting a name.", "no_title")
            changes["title"] = title
        if "summary" in changes:
            changes["summary"] = [" ".join(s.split()) for s in changes["summary"] if s.strip()]
        if "description" in changes:
            changes["description"] = _clean_description(changes["description"])
        changes["updatedAt"] = iso()
        return self.full(self.store.update(self._path(meeting_id), changes))

    def name_speaker(self, meeting_id: str, paragraph_id: str, speaker: str | None, same_voice: bool) -> Meeting:
        """Sets who said a paragraph. With same_voice, every paragraph with the same old name changes too."""
        doc = self._doc(meeting_id)
        paras = doc.get("paragraphs", [])
        target = next((p for p in paras if p.get("id") == paragraph_id), None)
        if target is None:
            raise NotFound("paragraph")
        old = target.get("speaker")
        clean = " ".join((speaker or "").split())[:40] or None
        for p in paras:
            if p is target or (same_voice and old and p.get("speaker") == old):
                p["speaker"] = clean
        people = {p["speaker"] for p in paras if p.get("speaker")}
        return self.full(
            self.store.update(
                self._path(meeting_id), {"paragraphs": paras, "peopleCount": len(people) or None, "updatedAt": iso()}
            )
        )

    def delete(self, meeting_id: str) -> None:
        doc = self._doc(meeting_id)
        _remove(doc.get("audioPath"))
        self.store.delete(self._path(meeting_id))

    def delete_audio(self, meeting_id: str) -> Meeting:
        doc = self._doc(meeting_id)
        _remove(doc.get("audioPath"))
        return self.full(self.store.update(self._path(meeting_id), {"audioPath": None, "updatedAt": iso()}))

    def _actions(self, doc: dict) -> list[ActionItem]:
        return [ActionItem.model_validate(a) for a in doc.get("actions", [])]

    def _save_actions(self, meeting_id: str, actions: list[ActionItem]) -> Meeting:
        return self.full(
            self.store.update(self._path(meeting_id), {"actions": [a.to_doc() for a in actions], "updatedAt": iso()})
        )

    def add_action(self, meeting_id: str, item: ActionIn) -> Meeting:
        actions = self._actions(self._doc(meeting_id))
        actions.append(ActionItem(id=self.store.new_id()[:10], **item.model_dump()))
        return self._save_actions(meeting_id, actions)

    def change_action(self, meeting_id: str, action_id: str, change: ActionChange) -> Meeting:
        actions = self._actions(self._doc(meeting_id))
        for i, a in enumerate(actions):
            if a.id == action_id:
                actions[i] = a.model_copy(update=change.model_dump(exclude_unset=True))
                break
        else:
            raise NotFound("action item")
        return self._save_actions(meeting_id, actions)

    def remove_action(self, meeting_id: str, action_id: str) -> Meeting:
        actions = [a for a in self._actions(self._doc(meeting_id)) if a.id != action_id]
        return self._save_actions(meeting_id, actions)

    def to_tasks(self, meeting_id: str, ids: list[str], tasks: Tasks) -> Meeting:
        doc = self._doc(meeting_id)
        actions = self._actions(doc)
        work = "work" if any(x.id == "work" for x in tasks.lists()) else None
        for i, a in enumerate(actions):
            if a.id in ids and not a.task_id:
                title = a.text if len(a.text) <= 120 else a.text[:117].rstrip() + "…"
                task = tasks.create(
                    TaskIn(
                        title=title,
                        list_id=work,
                        deadline=local_iso(a.due, "17:00", tasks.tz) if a.due else None,
                        notes=f'From the meeting "{doc.get("title")}" on {doc.get("date")}.',
                        source="meeting",
                        meeting_id=meeting_id,
                    )
                )
                actions[i] = a.model_copy(update={"task_id": task.id})
        return self._save_actions(meeting_id, actions)

    def export(self, meeting_id: str) -> tuple[str, str]:
        """The notes as a Markdown file: (file name, text)."""
        doc = self._doc(meeting_id)
        lines = [f"# {doc.get('title')}", ""]
        if doc.get("description"):
            lines += [doc["description"], ""]
        lines.append(f"Date: {doc.get('date')}")
        if doc.get("durationSec"):
            lines.append(f"Length: {round(doc['durationSec'] / 60)} min")
        lines += ["", "## Summary", ""]
        lines += [f"- {s}" for s in doc.get("summary", [])] or ["- (none)"]
        lines += ["", "## Action items", ""]
        for a in doc.get("actions", []):
            extra = ", ".join(
                x
                for x in (f"for {a['owner']}" if a.get("owner") else "", f"due {a['due']}" if a.get("due") else "")
                if x
            )
            box = "x" if a.get("status") == "done" else " "
            lines.append(f"- [{box}] {a.get('text')}" + (f" ({extra})" if extra else ""))
        if not doc.get("actions"):
            lines.append("- (none)")
        lines += ["", "## Transcript", ""]
        for p in doc.get("paragraphs", []):
            who = f"**{p['speaker']}** " if p.get("speaker") else ""
            lines += [f"{who}[{_clock(p.get('start', 0))}] {p.get('text')}", ""]
        safe = "".join(c if c.isalnum() or c in " -_" else "" for c in doc.get("title", "meeting")).strip() or "meeting"
        return f"{safe} {doc.get('date')}.md", "\n".join(lines).rstrip() + "\n"


def _clock(seconds: float) -> str:
    seconds = int(seconds or 0)
    h, rest = divmod(seconds, 3600)
    m, s = divmod(rest, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def _make_notes(paras: list[dict], options: dict, profile: dict, about: str | None = None) -> dict:
    """Summary, action items and tone labels. Falls back to the built-in rules if the AI service is down."""
    mode = helper.mode_for(profile)
    want_tone = bool(options.get("tone", True)) and mode == "ai"
    name = profile.get("name", "")
    day = today(profile.get("timeZone"))
    try:
        return helper.meeting_notes(paras, name, day, want_tone, mode, about)
    except AssistantUnavailable:
        log.info("AI helper unavailable; making notes with the built-in rules")
        notes = helper.meeting_notes(paras, name, day, False, "rules")
        notes["fallback"] = True
        return notes


class _Deleted(Exception):
    """The student deleted the meeting while Boost was still working on it."""


def process(store: Store, uid: str, meeting_id: str, profile: dict, notes_only: bool = False) -> None:
    """Background job: speech to text, then notes. Updates the meeting as it goes."""
    path = meeting_path(uid, meeting_id)

    def update(**changes):
        changes["updated_at"] = iso()
        if store.update(path, {_camel(k): v for k, v in changes.items()}) is None:
            raise _Deleted()

    try:
        doc = store.get(path)
        if doc is None:
            return
        options = doc.get("options", {})
        if notes_only:
            paras = [{**p, "tone": None} for p in doc.get("paragraphs", [])]
        else:
            # After a pause, carry on from where it stopped and keep what was written out before.
            earlier = [engine.Segment(**s) for s in doc.get("partial") or []]
            resume_from = float(doc.get("resumeFrom") or 0) if doc.get("partial") is not None else 0.0
            if doc.get("pauseRequested"):  # Pause was pressed before Boost got to it
                update(status="paused", pause_requested=False)
                return
            update(status="transcribing", progress=doc.get("progress", 0) if resume_from else 0, started_at=iso())
            looked = {"at": time.monotonic()}

            def keep_going() -> bool:
                if time.monotonic() - looked["at"] < PAUSE_CHECK_SECONDS:
                    return True
                looked["at"] = time.monotonic()
                latest = store.get(path)
                return latest is not None and not latest.get("pauseRequested")

            carry_on = {"start_at": resume_from} if resume_from else {}
            with _audio_file(doc.get("audioPath")) as local:
                transcript = engine.transcribe(
                    str(local),
                    on_progress=lambda pct: update(progress=pct),
                    on_start=lambda seconds: update(duration_sec=round(seconds, 1)),
                    keep_going=keep_going,
                    **carry_on,
                )
            spoken = earlier + transcript.segments
            if transcript.stopped_at is not None:
                done = int(min(99, transcript.stopped_at / transcript.duration * 100)) if transcript.duration else 0
                update(
                    status="paused",
                    pause_requested=False,
                    progress=done,
                    partial=[{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text} for s in spoken],
                    resume_from=transcript.stopped_at,
                )
                return
            if not spoken:
                raise engine.NoSpeech()
            paras = engine.paragraphs(spoken)
            update(
                status="notes",
                progress=100,
                paragraphs=paras,
                duration_sec=round(transcript.duration, 1),
                language=transcript.language or doc.get("language"),
                partial=None,
                resume_from=None,
            )

        changes: dict = {"paragraphs": paras}
        if options.get("notes", True) or options.get("tone", True):
            notes = _make_notes(paras, options, profile, doc.get("description"))
            if options.get("notes", True):
                old = {a.get("text"): a for a in doc.get("actions", []) if a.get("taskId")}
                changes["summary"] = notes["summary"]
                changes["actions"] = [
                    {
                        "id": f"a{i}",
                        "text": a["text"],
                        "owner": a.get("owner"),
                        "due": a.get("due"),
                        "status": "todo",
                        "taskId": (old.get(a["text"]) or {}).get("taskId"),
                    }
                    for i, a in enumerate(notes["actions"])
                ]
            for index, tone in notes.get("tone", {}).items():
                paras[index]["tone"] = tone
            changes["made_by"] = notes["madeBy"]
        if not notes_only and not options.get("keepAudio"):
            _remove(doc.get("audioPath"))
            changes["audio_path"] = None
        update(status="ready", error=None, ready_at=iso(), **changes)
        add_notice(
            store,
            uid,
            "meeting",
            "Notes ready: {title}",
            f"/meetings/{meeting_id}",
            key=f"meeting-{meeting_id}",
            values={"title": doc.get("title") or "Meeting"},
            translate=("title",) if not doc.get("title") else (),
        )
    except _Deleted:
        # The recording may still have been open when it was deleted, so remove any copy left behind.
        storage.delete_matching(uid, "meetings", meeting_id)
    except AppError as exc:
        _failed(store, path, exc.message)
    except Exception:  # never leave a meeting stuck on "working on it"
        log.exception("Meeting processing failed")
        _failed(store, path, "Something went wrong while making the notes. Press Try again.")
    finally:
        _running.discard(meeting_id)


def _failed(store: Store, path: str, message: str) -> None:
    store.update(path, {"status": "failed", "error": message, "updatedAt": iso()})


def _is_old_path(path: str) -> bool:
    """Recordings uploaded before storage keys were used have a full path on this server."""
    return os.path.isabs(path)


def _audio_exists(path: str | None) -> bool:
    if not path:
        return False
    if _is_old_path(path):
        return os.path.exists(path)
    try:
        return bool(storage.size_of(path))
    except NotFound:
        return False


@contextlib.contextmanager
def _audio_file(path: str | None):
    if not path:
        raise BadRequest("The recording was deleted, so it can't be run again. Please upload it again.", "no_audio")
    if _is_old_path(path):
        yield Path(path)
        return
    with storage.opened(path) as local:
        yield local


def _remove(path: str | None) -> None:
    if not path:
        return
    if not _is_old_path(path):
        storage.delete(path)
        return
    if os.path.exists(path):
        try:
            os.remove(path)
        except OSError:
            log.warning("Could not delete a recording file")


def _camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(w.title() for w in rest)


def clear_uploads(uid: str) -> None:
    folder = get_settings().upload_dir / uid
    if folder.exists():
        shutil.rmtree(folder, ignore_errors=True)


def _clean_description(text: str | None) -> str | None:
    """Tidy spaces but keep line breaks. Empty means no description."""
    if not text:
        return None
    lines = [" ".join(line.split()) for line in text.strip().splitlines()]
    cleaned = "\n".join(lines).strip()[:1000]
    return cleaned or None
