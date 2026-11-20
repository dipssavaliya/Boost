from fastapi import APIRouter, Depends, Query

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..store import Store, get_store
from .models import Answer, Suggestion, SuggestionIn
from .service import Suggestions, sent_by, suggest

router = APIRouter(prefix="/api/suggestions", tags=["suggestions"])


def suggestions_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Suggestions:
    load_profile(store, user)
    return Suggestions(store, user.uid, store.get(profile_path(user.uid)) or {})


@router.get("", response_model=list[Suggestion])
def open_suggestions(include: str | None = None, suggestions: Suggestions = Depends(suggestions_for)):
    """Ideas waiting for an answer. `include` also returns one the student said "not now" to."""
    return suggestions.open(include)


@router.post("/{suggestion_id}/add", response_model=Answer)
def add(suggestion_id: str, suggestions: Suggestions = Depends(suggestions_for)):
    return suggestions.add(suggestion_id)


@router.post("/{suggestion_id}/not-now", response_model=Answer)
def not_now(suggestion_id: str, suggestions: Suggestions = Depends(suggestions_for)):
    return suggestions.not_now(suggestion_id)


@router.post("/{suggestion_id}/undo", response_model=Answer)
def undo(suggestion_id: str, suggestions: Suggestions = Depends(suggestions_for)):
    return suggestions.undo(suggestion_id)


# ---------- mentors ----------
@router.post("/sent", response_model=Suggestion, status_code=201)
def send(data: SuggestionIn, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    profile = load_profile(store, user)
    return suggest(store, user.uid, profile.name or "Your mentor", data)


@router.get("/sent", response_model=list[Suggestion])
def sent(
    student_id: str | None = Query(default=None, alias="studentId"),
    user: CurrentUser = Depends(current_user),
    store: Store = Depends(get_store),
):
    return sent_by(store, user.uid, student_id)
