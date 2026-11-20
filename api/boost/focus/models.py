from typing import Literal

from pydantic import Field

from ..common.model import ApiModel
from ..planning.models import Reshuffle
from ..tasks.models import Colour, Step

TimerState = Literal["running", "paused", "aside", "finished"]
Outcome = Literal["done", "early", "stopped"]
# Why a timer paused: the student pressed Pause, started another timer, took a break, or Boost
# paused it because no screen showed it ("away"), nothing was done long after its time ("idle"),
# or the day ended ("midnight").
PauseReason = Literal["you", "switch", "break", "away", "idle", "midnight"]


class Timer(ApiModel):
    id: str
    task_id: str | None = None
    title: str
    list_id: str | None = None
    colour: Colour = "grey"
    list_name: str | None = None
    when: str = "inbox"
    started_how: Literal["auto", "manual"] = "manual"
    started_at: str
    planned_minutes: int
    extra_minutes: int = 0
    elapsed_seconds: float = 0
    resumed_at: str | None = None
    state: TimerState = "running"
    pause_reason: PauseReason | None = None
    paused_at: str | None = None
    step_index: int = 0
    step_count: int = 0
    steps: list[Step] = Field(default_factory=list)
    open_ended: bool = False
    outcome: Outcome | None = None
    finished_at: str | None = None
    can_extend: bool = True


class NextUp(ApiModel):
    key: str
    title: str
    start: int
    task_id: str | None = None
    event: bool = False
    fixed: bool = False
    minutes: int = 0
    minutes_away: int
    list_name: str | None = None
    colour: Colour = "grey"
    step_count: int = 0


class BreakState(ApiModel):
    started_at: str
    minutes: int
    finished_title: str
    next: NextUp | None = None


class FocusState(ApiModel):
    current: Timer | None = None
    others: list[Timer] = Field(default_factory=list)
    # "Stop for now": kept with their time, to carry on later today.
    aside: list[Timer] = Field(default_factory=list)
    next: NextUp | None = None
    # A planned task whose time has come and that has no timer yet ("Time to start").
    due: NextUp | None = None
    auto_start: bool = True
    heads_up: bool = False
    floating: bool = False
    notifications_paused: bool = True
    sound_on: bool = False
    rest: BreakState | None = None
    change: Reshuffle | None = None
    anytime: list[dict] = Field(default_factory=list)


class WatchIn(ApiModel):
    # The last time the student clicked or typed in Boost (any tab).
    active_at: str | None = Field(default=None, max_length=40)


class TaskIdIn(ApiModel):
    task_id: str = Field(min_length=1, max_length=80)


class BreakEndIn(ApiModel):
    # Sent by the break page when its countdown reaches zero, to start the next task.
    start_next: bool = False


class StartIn(ApiModel):
    task_id: str | None = None
    title: str | None = Field(default=None, max_length=200)
    minutes: int | None = Field(default=None, ge=1, le=480)


class ResumeIn(ApiModel):
    id: str | None = None


class ExtendIn(ApiModel):
    minutes: int = Field(ge=1, le=240)


class FinishIn(ApiModel):
    outcome: Outcome = "done"


class SwitchIn(ApiModel):
    id: str


class FloatingIn(ApiModel):
    on: bool


class MoreBreakIn(ApiModel):
    minutes: int = Field(default=5, ge=1, le=30)
