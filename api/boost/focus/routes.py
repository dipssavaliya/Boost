import re

from fastapi import APIRouter, Depends, Header, Response

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..store import Store, get_store
from .models import (
    BreakEndIn,
    ExtendIn,
    FinishIn,
    FloatingIn,
    FocusState,
    MoreBreakIn,
    ResumeIn,
    StartIn,
    SwitchIn,
    TaskIdIn,
    WatchIn,
)
from .service import Focus

router = APIRouter(prefix="/api/focus", tags=["focus"])
WATCHER = re.compile(r"^[a-z]{2,12}:[A-Za-z0-9_-]{4,40}$")


def focus_for(
    user: CurrentUser = Depends(current_user),
    store: Store = Depends(get_store),
    x_boost_watcher: str | None = Header(default=None),
) -> Focus:
    """`X-Boost-Watcher: kind:id` comes from a screen that shows the timer (see timing.py)."""
    load_profile(store, user)
    watcher = x_boost_watcher if x_boost_watcher and WATCHER.match(x_boost_watcher) else None
    return Focus(store, user.uid, store.get(profile_path(user.uid)) or {}, watcher=watcher)


@router.get("", response_model=FocusState)
def state(focus: Focus = Depends(focus_for)):
    return focus.state()


@router.post("/watch", status_code=204)
def watch(data: WatchIn, focus: Focus = Depends(focus_for)):
    focus.active_at = data.active_at
    focus.watch()
    return Response(status_code=204)


@router.post("/unseen", status_code=204)
def unseen(focus: Focus = Depends(focus_for)):
    focus.unseen()
    return Response(status_code=204)


@router.post("/aside", response_model=FocusState)
def aside(focus: Focus = Depends(focus_for)):
    return focus.set_aside()


@router.post("/auto-start", response_model=FocusState)
def auto_start(data: TaskIdIn, focus: Focus = Depends(focus_for)):
    return focus.auto_start(data.task_id)


@router.post("/not-now", response_model=FocusState)
def not_now(data: TaskIdIn, focus: Focus = Depends(focus_for)):
    return focus.not_now(data.task_id)


@router.post("/start", response_model=FocusState)
def start(data: StartIn, focus: Focus = Depends(focus_for)):
    return focus.start(data.task_id, data.title, data.minutes)


@router.post("/pause", response_model=FocusState)
def pause(focus: Focus = Depends(focus_for)):
    return focus.pause()


@router.post("/resume", response_model=FocusState)
def resume(data: ResumeIn, focus: Focus = Depends(focus_for)):
    return focus.resume(data.id)


@router.post("/switch", response_model=FocusState)
def switch(data: SwitchIn, focus: Focus = Depends(focus_for)):
    return focus.switch(data.id)


@router.post("/extend", response_model=FocusState)
def extend(data: ExtendIn, focus: Focus = Depends(focus_for)):
    return focus.extend(data.minutes)


@router.post("/undo/{reshuffle_id}", response_model=FocusState)
def undo(reshuffle_id: str, focus: Focus = Depends(focus_for)):
    return focus.undo(reshuffle_id)


@router.post("/next-step", response_model=FocusState)
def next_step(focus: Focus = Depends(focus_for)):
    return focus.next_step()


@router.post("/finish", response_model=FocusState)
def finish(data: FinishIn, focus: Focus = Depends(focus_for)):
    return focus.finish(data.outcome)


@router.post("/dismiss-heads-up", response_model=FocusState)
def dismiss_heads_up(focus: Focus = Depends(focus_for)):
    return focus.dismiss_heads_up()


@router.post("/move-next", response_model=FocusState)
def move_next(focus: Focus = Depends(focus_for)):
    return focus.move_next()


@router.post("/floating", response_model=FocusState)
def floating(data: FloatingIn, focus: Focus = Depends(focus_for)):
    return focus.set_floating(data.on)


@router.post("/break/more", response_model=FocusState)
def break_more(data: MoreBreakIn, focus: Focus = Depends(focus_for)):
    return focus.break_more(data.minutes)


@router.post("/break/move-next", response_model=FocusState)
def break_move_next(focus: Focus = Depends(focus_for)):
    return focus.break_move_next()


@router.post("/break/start-now", response_model=FocusState)
def break_start_now(focus: Focus = Depends(focus_for)):
    return focus.break_start_now()


@router.post("/break/rest", response_model=FocusState)
def quiet_rest(data: MoreBreakIn, focus: Focus = Depends(focus_for)):
    return focus.quiet_rest(data.minutes)


@router.post("/break/end", response_model=FocusState)
def break_end(data: BreakEndIn | None = None, focus: Focus = Depends(focus_for)):
    return focus.break_end(bool(data and data.start_next))
