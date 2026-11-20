from fastapi import APIRouter, Depends, Path, Query

from ..tasks.models import Task
from ..tasks.routes import tasks_for
from ..tasks.service import Tasks
from .models import (
    BreakIn,
    Calendar,
    Candidates,
    EventChange,
    EventDetails,
    EventOut,
    ExtendIn,
    MoveIn,
    OrderIn,
    Plan,
    PlanChange,
    PlanIn,
    ReshuffleNote,
)
from .service import Planner

router = APIRouter(prefix="/api", tags=["planning"])
DAY = Path(pattern=r"^(\d{4}-\d{2}-\d{2}|today)$")


def planner_for(tasks: Tasks = Depends(tasks_for)) -> Planner:
    return Planner(tasks, follow_clock=True)


def _day(planner: Planner, day: str) -> str:
    return planner.tasks.today if day == "today" else day


@router.get("/plans/{day}", response_model=Plan)
def get_plan(day: str = DAY, planner: Planner = Depends(planner_for)):
    return planner.plan(_day(planner, day))


@router.get("/plans/{day}/candidates", response_model=Candidates)
def candidates(day: str = DAY, planner: Planner = Depends(planner_for)):
    return planner.candidates(_day(planner, day))


@router.post("/plans/{day}/preview", response_model=Plan)
def preview(data: PlanIn, day: str = DAY, planner: Planner = Depends(planner_for)):
    return planner.preview(_day(planner, day), data)


@router.put("/plans/{day}", response_model=Plan)
def use_plan(data: PlanIn, day: str = DAY, planner: Planner = Depends(planner_for)):
    return planner.use(_day(planner, day), data)


@router.post("/plans/{day}/breaks", response_model=Plan, status_code=201)
def add_break(
    data: BreakIn, day: str = DAY, after: str | None = Query(default=None), planner: Planner = Depends(planner_for)
):
    return planner.add_break(_day(planner, day), data.minutes, data.label, after)


@router.delete("/plans/{day}/breaks/{key}", response_model=Plan)
def remove_break(key: str, day: str = DAY, planner: Planner = Depends(planner_for)):
    return planner.remove_break(_day(planner, day), key)


@router.post("/plans/{day}/order", response_model=Plan)
def order(data: OrderIn, day: str = DAY, planner: Planner = Depends(planner_for)):
    return planner.order(_day(planner, day), data.keys)


@router.post("/plans/{day}/tasks/{task_id}/extend", response_model=PlanChange)
def extend(task_id: str, data: ExtendIn, day: str = DAY, planner: Planner = Depends(planner_for)):
    plan, reshuffle = planner.extend(_day(planner, day), task_id, data.minutes)
    return PlanChange(plan=plan, reshuffle=reshuffle)


@router.post("/plans/{day}/tasks/{task_id}/move", response_model=PlanChange)
def move(task_id: str, data: MoveIn, day: str = DAY, planner: Planner = Depends(planner_for)):
    plan, reshuffle = planner.move(_day(planner, day), task_id, data.to)
    return PlanChange(plan=plan, reshuffle=reshuffle)


@router.get("/reshuffles/latest", response_model=ReshuffleNote | None)
def latest_reshuffle(planner: Planner = Depends(planner_for)):
    return planner.latest_note()


@router.post("/reshuffles/{reshuffle_id}/dismiss", status_code=204)
def dismiss_reshuffle(reshuffle_id: str, planner: Planner = Depends(planner_for)):
    planner.dismiss(reshuffle_id)


@router.post("/events", response_model=EventOut, status_code=201)
def add_event(details: EventDetails, planner: Planner = Depends(planner_for)):
    """An event on the calendar only (a meeting, an appointment). It is not added to Tasks."""
    return planner.add_event(details)


@router.get("/events/{event_id}", response_model=EventOut)
def get_event(event_id: str, planner: Planner = Depends(planner_for)):
    return planner.get_event(event_id)


@router.patch("/events/{event_id}", response_model=EventOut)
def change_event(event_id: str, change: EventChange, planner: Planner = Depends(planner_for)):
    return planner.change_event(event_id, change)


@router.delete("/events/{event_id}", status_code=204)
def delete_event(event_id: str, planner: Planner = Depends(planner_for)):
    planner.delete_event(event_id)


@router.post("/reshuffles/{reshuffle_id}/undo", response_model=Plan)
def undo(reshuffle_id: str, planner: Planner = Depends(planner_for)):
    return planner.undo(reshuffle_id)


@router.post("/calendar/place/{task_id}", response_model=Task)
def place(task_id: str, planner: Planner = Depends(planner_for)):
    """Gives a task the first free time that fits it (the keyboard way to drag it onto the calendar)."""
    return planner.place(task_id)


@router.get("/calendar", response_model=Calendar)
def calendar(
    start: str = Query(pattern=r"^\d{4}-\d{2}-\d{2}$"),
    days: int = Query(default=7, ge=1, le=42),
    planner: Planner = Depends(planner_for),
):
    return planner.calendar(start, days)
