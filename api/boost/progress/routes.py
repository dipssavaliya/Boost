from fastapi import APIRouter, Depends

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..store import Store, get_store
from .models import (
    EveningReview,
    Milestone,
    MilestoneChange,
    MilestoneIn,
    Overview,
    Range,
    ReflectionIn,
    ReportData,
    SharedReport,
    ShareIn,
)
from .service import Progress

router = APIRouter(prefix="/api/progress", tags=["progress"])


def progress_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Progress:
    load_profile(store, user)
    return Progress(store, user.uid, store.get(profile_path(user.uid)) or {})


@router.get("", response_model=Overview)
def overview(range: Range = "week", progress: Progress = Depends(progress_for)):
    return progress.overview(range)


@router.get("/evening", response_model=EveningReview)
def evening(progress: Progress = Depends(progress_for)):
    return progress.evening()


@router.put("/evening", response_model=EveningReview)
def save_reflection(data: ReflectionIn, progress: Progress = Depends(progress_for)):
    return progress.save_reflection(data)


@router.get("/milestones", response_model=list[Milestone])
def milestones(progress: Progress = Depends(progress_for)):
    return progress.milestones()


@router.post("/milestones", response_model=list[Milestone], status_code=201)
def add_milestone(data: MilestoneIn, progress: Progress = Depends(progress_for)):
    return progress.add_milestone(data)


@router.patch("/milestones/{milestone_id}", response_model=list[Milestone])
def change_milestone(milestone_id: str, change: MilestoneChange, progress: Progress = Depends(progress_for)):
    return progress.change_milestone(milestone_id, change)


@router.delete("/milestones/{milestone_id}", response_model=list[Milestone])
def delete_milestone(milestone_id: str, progress: Progress = Depends(progress_for)):
    return progress.delete_milestone(milestone_id)


@router.get("/report", response_model=ReportData)
def report(progress: Progress = Depends(progress_for)):
    return progress.report()


@router.post("/report/share", response_model=SharedReport, status_code=201)
def share(data: ShareIn, progress: Progress = Depends(progress_for)):
    return progress.share(data.markdown, data.week_start)


@router.get("/reports", response_model=list[SharedReport])
def shared(progress: Progress = Depends(progress_for)):
    return progress.shared()
