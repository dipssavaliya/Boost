import logging
import secrets

from fastapi import APIRouter, Depends, Header
from fastapi.responses import JSONResponse

from ..auth import CurrentUser, current_user
from ..common.clock import iso
from ..config import get_settings
from ..errors import BadRequest, NotFound
from ..files import storage
from ..meetings.service import clear_uploads
from ..mentoring.links import connect_with_code, has_invite, intern_code
from ..store import Store, get_store
from .models import (
    BodyReminders,
    Device,
    DeviceIn,
    FocusSettings,
    MentorStart,
    NotificationSettings,
    Preferences,
    Privacy,
    Profile,
    ProfileChange,
    Sounds,
    TodayCardsChange,
)
from .service import delete_everything, export_everything, load_profile, profile_path

router = APIRouter(prefix="/api/me", tags=["account"])
log = logging.getLogger("boost.account")


@router.get("", response_model=Profile)
def me(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    return load_profile(store, user)


def _check_mentor_code(code: str | None) -> None:
    """Only people Sapphire approved can make themselves a mentor. (An intern inviting someone is the
    other way in, see mentoring.)"""
    accepted = get_settings().mentor_code_list
    if not accepted:
        raise BadRequest(
            "Mentor accounts aren't set up on this Boost server yet. Please ask Sapphire.",
            "mentor_not_set_up",
        )
    if not (code or "").strip():
        raise BadRequest("Please type the mentor code Sapphire gave you.", "mentor_code_needed")
    if not _sapphire_code(code):
        raise BadRequest(
            "That mentor code isn't right. Check it, or ask Sapphire for your code.",
            "bad_mentor_code",
        )


def _sapphire_code(code: str | None) -> bool:
    typed = (code or "").strip().upper()
    accepted = get_settings().mentor_code_list
    return bool(typed) and any(secrets.compare_digest(typed.encode(), ok.encode()) for ok in accepted)


@router.patch("", response_model=Profile)
def change_profile(change: ProfileChange, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    profile = load_profile(store, user)
    changes = change.to_doc(exclude_none=True)
    code = changes.pop("mentorCode", None)
    if changes.get("role") == "mentor" and profile.role != "mentor":
        _check_mentor_code(code)
        changes["mentorVerified"] = "code"
        changes["mentorVerifiedAt"] = iso()
    if "aiHelper" in changes:
        changes["aiHelperChangedAt"] = iso()
    if changes:
        store.update(profile_path(user.uid), changes)
    return load_profile(store, user)


@router.post("/mentor", response_model=Profile)
def start_as_mentor(data: MentorStart, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    """Right after someone makes their account as a mentor or manager. Nothing is saved when the code doesn't
    work, so the website can remove the new sign-in and let them try again."""
    code = (data.code or "").strip()
    found = intern_code(store, code) if code else None
    if found and found[1].get("studentId") == user.uid:
        found = None
    if found or (code and _sapphire_code(code)):
        how = "invite" if found else "code"
    elif not code and user.email and has_invite(store, user.email):
        how = "invite"
    elif (store.get(profile_path(user.uid)) or {}).get("role") == "mentor":
        how = None
    elif code:
        raise BadRequest(
            "That code doesn't work. Check it with your intern or with Sapphire. "
            "An intern's code works once, for 7 days.",
            "bad_code",
        )
    else:
        raise BadRequest(
            "Please type the code from your intern or from Sapphire. If an intern invited you by email, "
            "use the email address they used.",
            "mentor_code_needed",
        )
    profile = load_profile(store, user)  # made here when it's new: an invited email already starts as a mentor
    if how and profile.role != "mentor":
        store.update(profile_path(user.uid), {"role": "mentor", "mentorVerified": how, "mentorVerifiedAt": iso()})
        profile = load_profile(store, user)
    if found:
        connect_with_code(store, user, profile, *found)
    return load_profile(store, user)


def _save_section(store: Store, user: CurrentUser, field: str, value) -> Profile:
    load_profile(store, user)
    store.update(profile_path(user.uid), {field: value.to_doc()})
    return load_profile(store, user)


@router.put("/preferences", response_model=Preferences)
def save_preferences(prefs: Preferences, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    return _save_section(store, user, "preferences", prefs).preferences


@router.put("/sounds", response_model=Profile)
def save_sounds(sounds: Sounds, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    return _save_section(store, user, "sounds", sounds)


@router.put("/body-reminders", response_model=Profile)
def save_body_reminders(
    reminders: BodyReminders, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)
):
    return _save_section(store, user, "bodyReminders", reminders)


@router.put("/notifications", response_model=Profile)
def save_notifications(
    settings: NotificationSettings, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)
):
    return _save_section(store, user, "notifications", settings)


@router.put("/privacy", response_model=Profile)
def save_privacy(privacy: Privacy, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    return _save_section(store, user, "privacy", privacy)


@router.put("/focus", response_model=Profile)
def save_focus(settings: FocusSettings, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    return _save_section(store, user, "focus", settings)


@router.patch("/today-cards", response_model=Profile)
def change_today_cards(
    change: TodayCardsChange, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)
):
    profile = load_profile(store, user)
    cards = {**profile.today_cards.to_doc(), **change.to_doc(exclude_none=True)}
    store.update(profile_path(user.uid), {"todayCards": cards})
    return load_profile(store, user)


@router.post("/welcome-done", response_model=Profile)
def welcome_done(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    load_profile(store, user)
    store.update(profile_path(user.uid), {"welcomeDone": True})
    return load_profile(store, user)


@router.post("/tour-done", response_model=Profile)
def tour_done(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    load_profile(store, user)
    store.update(profile_path(user.uid), {"tourDone": True})
    return load_profile(store, user)


@router.post("/password-changed", response_model=Profile)
def password_changed(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    load_profile(store, user)
    store.update(profile_path(user.uid), {"passwordChangedAt": iso()})
    return load_profile(store, user)


# ---------- devices ("Signed in on") ----------
def _devices(store: Store, uid: str) -> str:
    return f"users/{uid}/devices"


@router.get("/devices", response_model=list[Device])
def devices(
    user: CurrentUser = Depends(current_user),
    store: Store = Depends(get_store),
    x_boost_device: str | None = Header(default=None),
):
    docs = [d for d in store.query(_devices(store, user.uid)) if not d.get("signedOut")]
    docs.sort(key=lambda d: d.get("lastSeen", ""), reverse=True)
    return [Device.model_validate({**d, "current": d["id"] == x_boost_device}) for d in docs]


@router.post("/devices", response_model=Device, status_code=201)
def register_device(data: DeviceIn, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    stamp = iso()
    device_id = store.new_id()
    doc = store.set(
        f"{_devices(store, user.uid)}/{device_id}",
        {"label": data.label.strip(), "lastSeen": stamp, "createdAt": stamp, "signedOut": False},
    )
    return Device.model_validate({**doc, "current": True})


@router.post("/devices/sign-out-others", response_model=list[Device])
def sign_out_others(
    user: CurrentUser = Depends(current_user),
    store: Store = Depends(get_store),
    x_boost_device: str | None = Header(default=None),
):
    for doc in store.query(_devices(store, user.uid)):
        if doc["id"] != x_boost_device:
            store.update(f"{_devices(store, user.uid)}/{doc['id']}", {"signedOut": True, "signedOutAt": iso()})
    return devices(user, store, x_boost_device)


@router.delete("/devices/{device_id}", status_code=204)
def forget_device(device_id: str, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    path = f"{_devices(store, user.uid)}/{device_id}"
    if store.get(path) is None:
        raise NotFound("device")
    store.update(path, {"signedOut": True, "signedOutAt": iso()})


# ---------- your data ----------
@router.get("/export")
def download_my_data(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    return JSONResponse(
        export_everything(store, user.uid),
        headers={"Content-Disposition": 'attachment; filename="boost-my-data.json"'},
    )


@router.delete("", status_code=204)
def delete_account(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    delete_everything(store, user.uid)
    clear_uploads(user.uid)
    storage.delete_all(user.uid)
    try:
        from firebase_admin import auth

        from ..firebase_app import firebase

        auth.delete_user(user.uid, app=firebase())
    except Exception:  # the data is gone either way; the sign-in record can be removed later
        log.warning("Could not remove sign-in record for a deleted account")
