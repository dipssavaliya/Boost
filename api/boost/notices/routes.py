from fastapi import APIRouter, Depends

from ..auth import CurrentUser, current_user
from ..common.model import ApiModel
from ..common.notices import NoticeText
from ..errors import NotFound
from ..store import Store, get_store

router = APIRouter(prefix="/api/notices", tags=["notices"])


class Notice(ApiModel):
    id: str
    kind: str
    title: str
    detail: str | None = None
    link: str | None = None
    link_label: str | None = None
    read: bool = False
    created_at: str
    text: NoticeText | None = None


@router.get("", response_model=list[Notice])
def notices(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    docs = store.query(f"users/{user.uid}/notices")
    docs.sort(key=lambda d: d.get("createdAt", ""), reverse=True)
    return docs[:50]


@router.post("/{notice_id}/read", status_code=204)
def mark_read(notice_id: str, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    if store.update(f"users/{user.uid}/notices/{notice_id}", {"read": True}) is None:
        raise NotFound("notice")


@router.post("/read-all", status_code=204)
def mark_all_read(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    for doc in store.query(f"users/{user.uid}/notices", [("read", "==", False)]):
        store.update(f"users/{user.uid}/notices/{doc['id']}", {"read": True})
