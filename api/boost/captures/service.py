"""Context Anchor: thoughts, screenshots, voice notes and short screen clips caught in a few seconds."""

import logging
from datetime import timedelta

from fastapi import UploadFile

from ..common.clock import iso, now, parse_iso, zone
from ..common.secret_text import seal, unseal
from ..errors import BadRequest, NotFound
from ..files import storage
from ..focus import timing
from ..speech import engine
from ..store import Store
from ..tasks.models import TaskIn
from ..tasks.service import Tasks
from .models import Capture, CaptureDay, CaptureDayCount, CaptureDays

log = logging.getLogger("boost.captures")

MIMES = {
    "screenshot": ("image/png", "image/jpeg", "image/webp"),
    "audio": (
        "audio/webm",
        "audio/ogg",
        "audio/mp4",
        "audio/x-m4a",
        "audio/aac",
        "audio/mpeg",
        "audio/wav",
        "audio/x-wav",
    ),
    "video": ("video/webm", "video/mp4"),
}
CLIP_LIMIT_MB = 60
# A voice note still "being written down" after this long is treated as not written down.
TRANSCRIBE_LIMIT = timedelta(minutes=10)
# Deleted captures can be brought back for a little while (Undo), then they go for good.
KEEP_DELETED = timedelta(minutes=10)


def submit(fn, *args) -> None:
    """Voice notes are written down in the background. Tests replace this to run straight away."""
    from ..meetings.service import submit as meetings_submit

    meetings_submit("speech", fn, *args)


def visible(docs: list[dict]) -> list[dict]:
    return [d for d in docs if not d.get("deletedAt")]


class Captures:
    def __init__(self, store: Store, uid: str, tz: str | None):
        self.store = store
        self.uid = uid
        self.tz = tz
        self.tasks = Tasks(store, uid, tz)
        self.today = self.tasks.today

    def _path(self, capture_id: str = "") -> str:
        return f"users/{self.uid}/captures" + (f"/{capture_id}" if capture_id else "")

    def _doc(self, capture_id: str, deleted: bool = False) -> dict:
        doc = self.store.get(self._path(capture_id))
        if doc is None or (doc.get("deletedAt") and not deleted):
            raise NotFound("capture")
        return doc

    @staticmethod
    def _out(doc: dict) -> Capture:
        transcribing = bool(doc.get("transcribing"))
        stuck = bool(
            transcribing
            and doc.get("transcribingSince")
            and now() - parse_iso(doc["transcribingSince"]) > TRANSCRIBE_LIMIT
        )
        return Capture.model_validate(
            {
                **doc,
                "note": unseal(doc.get("note")),
                "transcript": unseal(doc.get("transcript")),
                "hasFile": bool(doc.get("fileKey")),
                "transcribing": transcribing and not stuck,
                "transcribeFailed": bool(doc.get("transcribeFailed")) or stuck,
            }
        )

    def _focus_now(self) -> tuple[str | None, str | None]:
        """The task whose timer is really counting right now (not one paused or nobody watched)."""
        for doc in self.store.query(f"users/{self.uid}/focusSessions", [("state", "==", "running")]):
            if timing.settled(doc, now(), self.tz)["state"] == "running" and doc.get("taskId"):
                return doc["taskId"], doc.get("title")
        return None, None

    def _nearest(self, day: str, later: bool) -> str | None:
        """The closest other day with captures: one row read, not every capture."""
        found = self.store.query(
            self._path(), [("day", ">" if later else "<", day)], limit=1, order_by="day", descending=not later
        )
        return found[0]["day"] if found else None

    def day(self, day: str | None) -> CaptureDay:
        day = day or self.today
        docs = visible(self.store.query(self._path(), [("day", "==", day)]))
        docs.sort(key=lambda d: d.get("createdAt", ""))
        later = self._nearest(day, later=True)
        if later is None and day < self.today:
            later = self.today
        return CaptureDay(
            day=day,
            today=self.today,
            captures=[self._out(d) for d in docs],
            earlier_day=self._nearest(day, later=False),
            later_day=later,
        )

    def days(self, start: str, end: str) -> CaptureDays:
        """Days with captures from `start` up to (not including) `end`, for the calendar."""
        counts: dict[str, int] = {}
        for doc in visible(self.store.query(self._path(), [("day", ">=", start), ("day", "<", end)])):
            counts[doc["day"]] = counts.get(doc["day"], 0) + 1
        return CaptureDays(
            start=start,
            end=end,
            today=self.today,
            days=[CaptureDayCount(day=d, count=n) for d, n in sorted(counts.items())],
        )

    def for_task(self, task_id: str) -> list[Capture]:
        self.tasks.get(task_id)  # someone else's task, or none: not found
        docs = visible(self.store.query(self._path(), [("taskId", "==", task_id)]))
        return [self._out(d) for d in sorted(docs, key=lambda d: d.get("createdAt", ""))]

    async def add(
        self, kind: str, note: str | None, app: str | None, duration: float | None, file: UploadFile | None
    ) -> Capture:
        if kind not in ("text", "screenshot", "audio", "video"):
            raise BadRequest("That kind of capture isn't supported.")
        note = (note or "").strip()[:2000]
        if kind == "text" and not note:
            raise BadRequest("Type something to capture, or add a screenshot, audio or video.", "empty")
        if kind != "text" and file is None:
            raise BadRequest("The recording or screenshot didn't arrive. Please try again.", "no_file")
        moment = now().astimezone(zone(self.tz))
        capture_id = self.store.new_id()
        file_key, mime = None, None
        if file is not None and kind != "text":
            mime = (file.content_type or "").split(";")[0]
            if mime not in MIMES[kind]:
                raise BadRequest("That file type can't be used for this capture.", "bad_type")
            file_key, _ = await storage.save_upload(self.uid, "captures", capture_id, file, CLIP_LIMIT_MB)
        focus_task, focus_title = self._focus_now()
        transcribing = kind == "audio" and engine.available()
        doc = self.store.set(
            self._path(capture_id),
            {
                "kind": kind,
                "note": seal(note) if note else None,
                "app": (app or "").strip()[:80] or None,
                "day": moment.date().isoformat(),
                "minute": moment.hour * 60 + moment.minute,
                "fileKey": file_key,
                "mime": mime,
                "durationSec": round(min(float(duration or 0), 600), 1) or None,
                "transcript": None,
                "transcribing": transcribing,
                "transcribingSince": iso() if transcribing else None,
                "transcribeFailed": False,
                "taskId": None,
                "focusTaskId": focus_task,
                "focusTitle": focus_title,
                "deletedAt": None,
                "createdAt": iso(),
            },
        )
        if transcribing:
            submit(transcribe_capture, self.store, self.uid, capture_id)
        return self._out(doc)

    def change(self, capture_id: str, note: str | None) -> Capture:
        self._doc(capture_id)
        clean = (note or "").strip()[:2000]
        return self._out(self.store.update(self._path(capture_id), {"note": seal(clean) if clean else None}))

    def make_task(self, capture_id: str, title: str | None) -> Capture:
        doc = self._doc(capture_id)
        if doc.get("taskId") and self.store.get(f"users/{self.uid}/tasks/{doc['taskId']}"):
            return self._out(doc)
        text = title or unseal(doc.get("note")) or unseal(doc.get("transcript")) or ""
        default = {
            "screenshot": "Look at the screenshot from {time}",
            "audio": "Listen to the voice note from {time}",
            "video": "Watch the screen clip from {time}",
            "text": "Follow up on a capture from {time}",
        }[doc["kind"]]
        minute = int(doc.get("minute", 0))
        stamp = f"{(minute // 60) % 12 or 12}:{minute % 60:02d}"
        clean = " ".join(text.split())
        task_title = (clean[:117].rstrip() + "…") if len(clean) > 120 else clean
        details = [f"Captured on {doc['day']} at {stamp}" + (f" while in {doc['app']}." if doc.get("app") else ".")]
        if len(clean) > 120:
            details.append(clean)
        task = self.tasks.create(
            TaskIn(title=task_title or default.format(time=stamp), notes="\n".join(details), source="capture")
        )
        return self._out(
            self.store.update(self._path(capture_id), {"taskId": task.id, "taskTitle": task.title, "taskHow": "made"})
        )

    def attach(self, capture_id: str, task_id: str) -> Capture:
        """Adds the capture to a task that already exists (yours only)."""
        self._doc(capture_id)
        task = self.tasks.get(task_id)
        return self._out(
            self.store.update(self._path(capture_id), {"taskId": task.id, "taskTitle": task.title, "taskHow": "added"})
        )

    def delete(self, capture_id: str) -> None:
        """Gone from every list straight away; Undo can bring it back for a few minutes."""
        self._doc(capture_id)
        self.store.update(self._path(capture_id), {"deletedAt": iso()})

    def restore(self, capture_id: str) -> Capture:
        self._doc(capture_id, deleted=True)
        return self._out(self.store.update(self._path(capture_id), {"deletedAt": None}))

    def transcribe(self, capture_id: str) -> Capture:
        """Writes a voice note down now and waits for it ("Try again")."""
        doc = self._doc(capture_id)
        if doc.get("kind") != "audio" or not doc.get("fileKey"):
            raise BadRequest("Only voice notes can be written down.", "not_voice")
        if not engine.available():
            raise BadRequest("Writing down voice notes isn't turned on here.", "speech_off")
        self.store.update(
            self._path(capture_id), {"transcribing": True, "transcribingSince": iso(), "transcribeFailed": False}
        )
        transcribe_capture(self.store, self.uid, capture_id)
        return self._out(self._doc(capture_id))

    def file_key(self, capture_id: str) -> tuple[str, str]:
        doc = self._doc(capture_id)
        if not doc.get("fileKey") or storage.size_of(doc["fileKey"]) is None:
            raise NotFound("file")
        return doc["fileKey"], doc.get("mime") or "application/octet-stream"


def transcribe_capture(store: Store, uid: str, capture_id: str) -> None:
    path = f"users/{uid}/captures/{capture_id}"
    doc = store.get(path)
    if not doc or not doc.get("fileKey"):
        return
    try:
        with storage.opened(doc["fileKey"]) as local:
            result = engine.transcribe(str(local), batched=False)
        text = " ".join(s.text for s in result.segments).strip()
        store.update(
            path,
            {
                "transcript": seal(text) if text else None,
                "transcribing": False,
                "transcribeFailed": False,
                "durationSec": doc.get("durationSec") or round(result.duration, 1),
            },
        )
    except Exception:  # a voice note that can't be written down still plays
        log.info("Voice note could not be written down")
        store.update(path, {"transcribing": False, "transcribeFailed": True})
