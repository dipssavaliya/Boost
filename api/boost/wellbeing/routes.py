from fastapi import APIRouter, Depends

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..common.model import ApiModel
from ..store import Store, get_store
from .models import (
    Checkin,
    CheckinIn,
    ConditionOptionIn,
    ConditionsIn,
    ConditionsOut,
    ListsIn,
    MoodEntry,
    MoodIn,
    Overview,
)
from .service import Wellbeing

router = APIRouter(prefix="/api/wellbeing", tags=["wellbeing"])


def wellbeing_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Wellbeing:
    load_profile(store, user)
    return Wellbeing(store, user.uid, store.get(profile_path(user.uid)) or {})


class Lists(ApiModel):
    helps: list[str]
    stresses: list[str]


class Hidden(ApiModel):
    hidden: bool


@router.get("", response_model=Overview)
def overview(wellbeing: Wellbeing = Depends(wellbeing_for)):
    return wellbeing.overview()


@router.delete("", status_code=204)
def delete_all(wellbeing: Wellbeing = Depends(wellbeing_for)):
    """Removes every check-in, mood, condition and list. Tasks and everything else stay."""
    wellbeing.delete_all()


@router.get("/checkin", response_model=Checkin | None)
def todays_checkin(wellbeing: Wellbeing = Depends(wellbeing_for)):
    return wellbeing.checkin()


@router.put("/checkin", response_model=Checkin)
def save_checkin(data: CheckinIn, wellbeing: Wellbeing = Depends(wellbeing_for)):
    return wellbeing.save_checkin(data)


@router.post("/moods", response_model=MoodEntry, status_code=201)
def log_mood(data: MoodIn, wellbeing: Wellbeing = Depends(wellbeing_for)):
    return wellbeing.log_mood(data.mood, data.day)


@router.delete("/moods/{mood_id}", status_code=204)
def delete_mood(mood_id: str, wellbeing: Wellbeing = Depends(wellbeing_for)):
    wellbeing.delete_mood(mood_id)


@router.put("/conditions", response_model=ConditionsOut)
def set_conditions(data: ConditionsIn, wellbeing: Wellbeing = Depends(wellbeing_for)):
    return wellbeing.set_conditions(data)


@router.post("/conditions/options", response_model=ConditionsOut, status_code=201)
def add_condition(data: ConditionOptionIn, wellbeing: Wellbeing = Depends(wellbeing_for)):
    return wellbeing.add_option(data.name, data.kind)


@router.put("/lists", response_model=Lists)
def set_lists(data: ListsIn, wellbeing: Wellbeing = Depends(wellbeing_for)):
    helps, stresses = wellbeing.set_lists(data)
    return Lists(helps=helps, stresses=stresses)


@router.put("/suggestions", status_code=204)
def hide_suggestions(data: Hidden, wellbeing: Wellbeing = Depends(wellbeing_for)):
    wellbeing.hide_suggestions(data.hidden)


@router.put("/masking-note", status_code=204)
def hide_masking_note(data: Hidden, wellbeing: Wellbeing = Depends(wellbeing_for)):
    wellbeing.hide_masking_note(data.hidden)
