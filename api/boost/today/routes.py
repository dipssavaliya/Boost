from typing import Literal

from fastapi import APIRouter, Depends

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..store import Store, get_store
from .models import LogResult, SnoozeIn, TodayInfo
from .service import Today

router = APIRouter(prefix="/api/today", tags=["today"])
Kind = Literal["water", "eat", "move", "bathroom", "rest"]


def today_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Today:
    load_profile(store, user)
    return Today(store, user.uid, store.get(profile_path(user.uid)) or {})


@router.get("", response_model=TodayInfo)
def info(today: Today = Depends(today_for)):
    return today.info()


@router.post("/review/hide", status_code=204)
def hide_review(today: Today = Depends(today_for)):
    today.hide_review(True)


@router.post("/review/show", status_code=204)
def show_review(today: Today = Depends(today_for)):
    today.hide_review(False)


@router.post("/body/{kind}/log", response_model=LogResult, status_code=201)
def log_body(kind: Kind, today: Today = Depends(today_for)):
    return today.log_body(kind)


@router.delete("/body/logs/{log_id}", status_code=204)
def undo_log(log_id: str, today: Today = Depends(today_for)):
    today.undo_log(log_id)


@router.post("/body/{kind}/snooze")
def snooze(kind: Kind, data: SnoozeIn, today: Today = Depends(today_for)):
    return {"until": today.snooze(kind, data.minutes)}


@router.delete("/body/{kind}/snooze", status_code=204)
def unsnooze(kind: Kind, today: Today = Depends(today_for)):
    today.unsnooze(kind)
