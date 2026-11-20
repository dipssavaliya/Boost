"""Where files people add are kept: a folder on this server, or a Cloud Storage bucket when hosted.

Keys look like "{uid}/{area}/{id}{ext}". Nothing outside the student's own folder can be reached.
Everything else in Boost goes through these functions, so switching between a folder and a
bucket is only a setting (STORAGE_BUCKET).
"""

import contextlib
import logging
import re
import shutil
from collections.abc import Iterator
from datetime import timedelta
from pathlib import Path

from fastapi import UploadFile

from ..config import get_settings
from ..errors import AppError, BadRequest, NotFound

log = logging.getLogger("boost.files")
CHUNK = 1024 * 1024
SAFE = re.compile(r"^[A-Za-z0-9_-]+/[a-z-]+/[A-Za-z0-9_-]+(\.[a-z0-9]{1,5})?$")


class TooBig(AppError):
    def __init__(self, limit_mb: int):
        super().__init__(413, "too_big", f"This file is bigger than {limit_mb} MB. Please choose a smaller one.")


def _check(key: str) -> str:
    if not SAFE.match(key):
        raise NotFound("file")
    return key


def _bucket():
    from firebase_admin import storage

    from ..firebase_app import firebase

    return storage.bucket(get_settings().storage_bucket, app=firebase())


def in_bucket() -> bool:
    return bool(get_settings().storage_bucket)


def make_key(uid: str, area: str, file_id: str, ext: str = "") -> str:
    ext = ext.lower() if re.match(r"^\.[A-Za-z0-9]{1,5}$", ext or "") else ""
    return _check(f"{uid}/{area}/{file_id}{ext}")


async def save_upload(
    uid: str, area: str, file_id: str, upload: UploadFile, limit_mb: int | None = None
) -> tuple[str, int]:
    """Saves an upload and returns (key, size). Checks the size while reading, so huge files stop early."""
    key = make_key(uid, area, file_id, Path(upload.filename or "").suffix)

    async def chunks():
        while chunk := await upload.read(CHUNK):
            yield chunk

    size = await save_stream(key, chunks(), limit_mb or get_settings().max_file_mb, upload.content_type)
    return key, size


def local_path(key: str) -> Path:
    """A path on this server for reading the file (downloads it first when kept in a bucket)."""
    settings = get_settings()
    path = settings.files_dir / _check(key)
    if not path.exists() and settings.storage_bucket:
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            _bucket().blob(key).download_to_filename(str(path))
        except Exception as exc:
            path.unlink(missing_ok=True)
            raise NotFound("file") from exc
    if not path.exists():
        raise NotFound("file")
    return path


@contextlib.contextmanager
def opened(key: str) -> Iterator[Path]:
    """A local path for the length of a "with" block. A copy downloaded from the bucket is removed after."""
    path = local_path(key)
    try:
        yield path
    finally:
        if in_bucket():
            path.unlink(missing_ok=True)


def stream(key: str) -> Iterator[bytes]:
    if in_bucket():
        # Read straight from the bucket, so nothing piles up on the server.
        try:
            handle = _bucket().blob(_check(key)).open("rb")
        except Exception as exc:
            raise NotFound("file") from exc
        with handle:
            while chunk := handle.read(CHUNK):
                yield chunk
        return
    with local_path(key).open("rb") as handle:
        while chunk := handle.read(CHUNK):
            yield chunk


async def save_stream(key: str, chunks, limit_mb: int, content_type: str | None = None) -> int:
    """Saves bytes as they arrive (a request body, an upload) under key. Returns the size."""
    settings = get_settings()
    limit = limit_mb * 1024 * 1024
    local = settings.files_dir / _check(key)
    local.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    with local.open("wb") as out:
        async for chunk in chunks:
            size += len(chunk)
            if size > limit:
                break
            out.write(chunk)
    if size > limit:
        local.unlink(missing_ok=True)
        raise TooBig(limit_mb)
    if size == 0:
        local.unlink(missing_ok=True)
        raise BadRequest("This file is empty. Please choose it again.", "empty")
    if settings.storage_bucket:
        _bucket().blob(key).upload_from_filename(str(local), content_type=content_type or None)
        local.unlink(missing_ok=True)
    return size


def size_of(key: str) -> int | None:
    """The stored size in bytes, or None when the file isn't there (yet)."""
    if in_bucket():
        blob = _bucket().get_blob(_check(key))
        return blob.size if blob is not None else None
    path = get_settings().files_dir / _check(key)
    return path.stat().st_size if path.exists() else None


def upload_url(key: str, content_type: str, minutes: int = 60) -> str:
    """A signed address the browser can PUT a big file to, straight into the bucket.

    On Google Cloud the server's own service account signs it (it needs the
    "Service Account Token Creator" role on itself), so no key file is needed.
    """
    import google.auth
    from google.auth.transport.requests import Request

    blob = _bucket().blob(_check(key))
    credentials, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
    if not credentials.valid:
        credentials.refresh(Request())
    extra = {}
    if not hasattr(credentials, "sign_bytes"):
        extra = {"service_account_email": credentials.service_account_email, "access_token": credentials.token}
    return blob.generate_signed_url(
        version="v4",
        expiration=timedelta(minutes=minutes),
        method="PUT",
        content_type=content_type,
        **extra,
    )


def delete(key: str | None) -> None:
    if not key:
        return
    settings = get_settings()
    try:
        (settings.files_dir / _check(key)).unlink(missing_ok=True)
        if settings.storage_bucket:
            _bucket().blob(key).delete()
    except NotFound:
        pass
    except Exception:  # a file that is already gone is fine
        log.info("Could not delete a stored file")


def delete_matching(uid: str, area: str, file_id: str) -> None:
    """Removes every stored copy of one file, whatever its extension."""
    settings = get_settings()
    folder = settings.files_dir / _check(f"{uid}/{area}/{file_id}").rsplit("/", 1)[0]
    for leftover in folder.glob(f"{file_id}.*") if folder.exists() else []:
        leftover.unlink(missing_ok=True)
    if settings.storage_bucket:
        try:
            for blob in _bucket().list_blobs(prefix=f"{uid}/{area}/{file_id}"):
                blob.delete()
        except Exception:
            log.info("Could not remove a stored file")


def delete_all(uid: str) -> None:
    settings = get_settings()
    shutil.rmtree(settings.files_dir / uid, ignore_errors=True)
    if settings.storage_bucket:
        try:
            for blob in _bucket().list_blobs(prefix=f"{uid}/"):
                blob.delete()
        except Exception:
            log.warning("Could not remove stored files for a deleted account")
