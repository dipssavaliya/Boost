"""Support: my files, and asking the Boost support team for help with Boost itself."""

import logging
import secrets
from pathlib import Path

from fastapi import UploadFile

from ..common.clock import iso
from ..common.secret_text import seal, unseal
from ..config import get_settings
from ..errors import BadRequest, NotFound
from ..files import storage
from ..jobs import mail
from ..store import Store
from . import preview as previews
from .models import AREA_WORDS, FileChange, MyFile, Preview, SupportIn, SupportRequest, clean_tags

log = logging.getLogger("boost.support")

ALLOWED = {
    ".pdf",
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".csv",
    ".txt",
    ".md",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".pptx",
}
FILE_MB = 25
# Letters and numbers that can't be mixed up when read aloud or typed (no 0/O, 1/I/L).
REFERENCE_LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"


class Support:
    def __init__(self, store: Store, uid: str, profile: dict):
        self.store = store
        self.uid = uid
        self.profile = profile
        self.tz = profile.get("timeZone")

    # ---------- my files ----------
    def _files(self, file_id: str = "") -> str:
        base = f"users/{self.uid}/files"
        return f"{base}/{file_id}" if file_id else base

    @staticmethod
    def _to_file(doc: dict) -> MyFile:
        return MyFile.model_validate({**doc, "typeName": previews.type_name(doc.get("ext", ""))})

    def files(self) -> list[MyFile]:
        items = [self._to_file(d) for d in self.store.query(self._files())]
        return sorted(items, key=lambda f: (not f.starred, f.name.lower()))

    def get_file(self, file_id: str) -> MyFile:
        doc = self.store.get(self._files(file_id))
        if doc is None:
            raise NotFound("file")
        return self._to_file(doc)

    async def add_file(self, upload: UploadFile, name: str | None, kind: str, tags: str | None) -> MyFile:
        original = Path(upload.filename or "file").name
        ext = Path(original).suffix.lower()
        if ext not in ALLOWED:
            raise BadRequest(
                "This kind of file can't be added. Try PDF, Word, Excel, CSV, text or a picture.", "bad_type"
            )
        file_id = self.store.new_id()
        key, size = await storage.save_upload(self.uid, "files", file_id, upload, FILE_MB)
        stamp = iso()
        doc = self.store.set(
            self._files(file_id),
            {
                "name": (name or "").strip()[:120] or Path(original).stem,
                "original": original[:200],
                "kind": kind,
                "ext": ext,
                "size": size,
                "mime": upload.content_type,
                "tags": clean_tags(tags),
                "starred": False,
                "fileKey": key,
                "createdAt": stamp,
                "updatedAt": stamp,
            },
        )
        return self._to_file(doc)

    def change_file(self, file_id: str, change: FileChange) -> MyFile:
        self.get_file(file_id)
        updates = change.to_doc(exclude_none=True)
        updates["updatedAt"] = iso()
        return self._to_file(self.store.update(self._files(file_id), updates))

    def delete_file(self, file_id: str) -> None:
        doc = self.store.get(self._files(file_id))
        if doc is None:
            raise NotFound("file")
        storage.delete(doc.get("fileKey"))
        self.store.delete(self._files(file_id))

    def file_key(self, file_id: str) -> tuple[str, str, str]:
        doc = self.store.get(self._files(file_id))
        if doc is None or not doc.get("fileKey"):
            raise NotFound("file")
        return doc["fileKey"], doc.get("mime") or "application/octet-stream", doc.get("original") or "file"

    def preview(self, file_id: str) -> Preview:
        doc = self.store.get(self._files(file_id))
        if doc is None:
            raise NotFound("file")
        with storage.opened(doc["fileKey"]) as path:
            return Preview.model_validate(previews.preview(path, doc.get("ext", "")))

    # ---------- help with Boost itself ----------
    def _to_request(self, doc: dict) -> SupportRequest:
        return SupportRequest.model_validate(
            {**doc, "details": unseal(doc.get("details")) or "", "tried": unseal(doc.get("tried"))}
        )

    def _reference(self) -> str:
        return "B-" + "".join(secrets.choice(REFERENCE_LETTERS) for _ in range(5))

    def report_problem(self, data: SupportIn) -> SupportRequest:
        """Saves a problem with Boost and emails it to the support team (SUPPORT_EMAIL). The answer says
        whether the email really went, so the screen never says "Sent" when it wasn't."""
        settings = get_settings()
        name = self.profile.get("name") or ""
        email = self.profile.get("email") or ""
        doc = self.store.set(
            f"supportRequests/{self.store.new_id()}",
            {
                "studentId": self.uid,
                "studentName": name,
                "studentEmail": email,
                "reference": self._reference(),
                "area": data.area,
                "summary": data.summary,
                "details": seal(data.details),
                "tried": seal(data.tried) if data.tried else None,
                "page": data.page,
                "device": data.device,
                "status": "sent",
                "createdAt": iso(),
            },
        )
        lines = [
            f"Reference: {doc['reference']}",
            f"From: {name} <{email}>" if email else f"From: {name or 'a Boost user'}",
            f"Part of Boost: {AREA_WORDS[data.area]}",
            "",
            "What happened:",
            data.details,
        ]
        if data.tried:
            lines += ["", "What they were trying to do:", data.tried]
        if data.page or data.device:
            lines += ["", "Technical details:"]
            lines += [f"Page: {data.page}"] if data.page else []
            lines += [f"Browser: {data.device}"] if data.device else []
        lines += ["", f"Sent from Boost ({settings.app_url})"]
        emailed = False
        if settings.support_email:
            emailed = mail.send(
                settings.support_email,
                f"[Boost support] {doc['reference']}: {data.summary}",
                "\n".join(lines),
                footer=False,
                reply_to=email or None,
            )
        if not emailed:
            log.warning("A support request was saved but not emailed: check SUPPORT_EMAIL and the SMTP settings")
        doc = self.store.update(f"supportRequests/{doc['id']}", {"emailed": emailed})
        return self._to_request(doc)

    def my_requests(self) -> list[SupportRequest]:
        docs = self.store.query("supportRequests", [("studentId", "==", self.uid)])
        return [self._to_request(d) for d in sorted(docs, key=lambda d: d.get("createdAt", ""), reverse=True)][:20]
