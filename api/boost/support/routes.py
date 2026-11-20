from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import StreamingResponse

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..files import storage
from ..files.names import content_disposition
from ..store import Store, get_store
from .models import FileChange, FileKind, MyFile, Preview, SupportIn, SupportRequest
from .service import Support

router = APIRouter(prefix="/api/support", tags=["support"])


def support_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Support:
    load_profile(store, user)
    return Support(store, user.uid, store.get(profile_path(user.uid)) or {})


# ---------- my files ----------
@router.get("/files", response_model=list[MyFile])
def files(support: Support = Depends(support_for)):
    return support.files()


@router.post("/files", response_model=MyFile, status_code=201)
async def add_file(
    file: UploadFile = File(...),
    name: str | None = Form(default=None, max_length=120),
    kind: FileKind = Form(default="other"),
    tags: str | None = Form(default=None, max_length=300),
    support: Support = Depends(support_for),
):
    return await support.add_file(file, name, kind, tags)


@router.get("/files/{file_id}", response_model=MyFile)
def get_file(file_id: str, support: Support = Depends(support_for)):
    return support.get_file(file_id)


@router.patch("/files/{file_id}", response_model=MyFile)
def change_file(file_id: str, change: FileChange, support: Support = Depends(support_for)):
    return support.change_file(file_id, change)


@router.delete("/files/{file_id}", status_code=204)
def delete_file(file_id: str, support: Support = Depends(support_for)):
    support.delete_file(file_id)


@router.get("/files/{file_id}/preview", response_model=Preview)
def preview(file_id: str, support: Support = Depends(support_for)):
    return support.preview(file_id)


@router.get("/files/{file_id}/download")
def download(file_id: str, inline: bool = False, support: Support = Depends(support_for)):
    key, mime, original = support.file_key(file_id)
    return StreamingResponse(
        storage.stream(key),
        media_type=mime,
        headers={"Content-Disposition": content_disposition(original, inline), "Cache-Control": "private, no-store"},
    )


# ---------- help with Boost itself ----------
@router.get("/requests", response_model=list[SupportRequest])
def my_requests(support: Support = Depends(support_for)):
    return support.my_requests()


@router.post("/requests", response_model=SupportRequest, status_code=201)
def report_problem(data: SupportIn, support: Support = Depends(support_for)):
    return support.report_problem(data)
