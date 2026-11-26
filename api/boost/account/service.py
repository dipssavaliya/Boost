from ..auth import CurrentUser
from ..common.clock import iso, today
from ..store import Store
from .models import Preferences, Profile

# Every collection kept under users/{uid}. Used for "Download my data" and "Delete my account".
USER_COLLECTIONS = [
    "lists",
    "tasks",
    "plans",
    "reshuffles",
    "meetings",
    "drafts",
    "checkins",
    "moods",
    "maskDays",
    "conditions",
    "wellbeingLists",
    "captures",
    "focusSessions",
    "focusState",
    "reviews",
    "milestones",
    "reports",
    "notices",
    "files",
    "devices",
    "bodyLogs",
    "events",
    "connections",
    "templates",
    "boostSuggestions",
    # Kept from earlier versions of Boost, so old data is still exported and deleted.
    "courseProgress",
]

# Shared records that mention the student by id.
SHARED = [
    ("supportRequests", "studentId"),
    ("suggestions", "studentId"),
    ("mentorLinks", "studentId"),
    ("mentorLinks", "mentorId"),
    ("sharedReports", "studentId"),
    ("timeOffers", "studentId"),
    ("reminders", "uid"),
    ("sessionJoins", "uid"),
    ("mentorCodes", "studentId"),
    # Kept from earlier versions of Boost, so old data is still exported and deleted.
    ("helpRequests", "studentId"),
    ("timeOffers", "mentorId"),
]


def profile_path(uid: str) -> str:
    return f"users/{uid}"


def active_mentor(store: Store, uid: str) -> dict | None:
    links = store.query("mentorLinks", [("studentId", "==", uid), ("status", "==", "active")], limit=1)
    if not links:
        return None
    link = links[0]
    return {
        "id": link.get("mentorId"),
        "name": link.get("mentorName") or "Your mentor",
        "email": link.get("mentorEmail"),
    }


def load_profile(store: Store, user: CurrentUser) -> Profile:
    """Returns the profile, creating it on first sign-in. Settings added later get their defaults."""
    doc = store.get(profile_path(user.uid))
    if doc is None:
        from ..mentoring.links import has_invite, tell_new_account  # imported here: links.py uses this file

        # Someone an intern invited by email starts as a mentor, not as an intern.
        invited = bool(user.email) and has_invite(store, user.email)
        doc = store.set(
            profile_path(user.uid),
            {
                "name": user.name,
                "email": user.email,
                "role": "mentor" if invited else "student",
                **({"mentorVerified": "invite", "mentorVerifiedAt": iso()} if invited else {}),
                "timeZone": "America/Toronto",
                "welcomeDone": False,
                "preferences": Preferences().to_doc(),
                "createdAt": iso(),
            },
        )
        if user.email:
            tell_new_account(store, user.uid, user.email)
    elif user.email and doc.get("email") != user.email:
        doc = store.update(profile_path(user.uid), {"email": user.email}) or doc
    # Days Boost was opened, for "12 days in a row" on Progress. Written once a day at most.
    day = today(doc.get("timeZone")).isoformat()
    if doc.get("lastActiveDay") != day:
        days = [d for d in (doc.get("activeDays") or []) if d != day][-399:] + [day]
        doc = store.update(profile_path(user.uid), {"lastActiveDay": day, "activeDays": days}) or doc
    mentor = active_mentor(store, user.uid) if doc.get("role", "student") == "student" else None
    return Profile.model_validate({**doc, "mentor": mentor})


def profile_doc(store: Store, uid: str) -> dict:
    return store.get(profile_path(uid)) or {}


def export_everything(store: Store, uid: str) -> dict:
    data: dict = {"profile": store.get(profile_path(uid)), "exportedAt": iso()}
    for name in USER_COLLECTIONS:
        docs = store.query(f"users/{uid}/{name}")
        if name == "connections":
            docs = [{k: v for k, v in d.items() if k not in ("tokens", "secret")} for d in docs]
        data[name] = docs
    for collection, field in SHARED:
        data.setdefault(collection, [])
        data[collection] += store.query(collection, [(field, "==", uid)])
    return data


def delete_everything(store: Store, uid: str) -> None:
    for name in USER_COLLECTIONS:
        store.delete_collection(f"users/{uid}/{name}")
    for collection, field in SHARED:
        for doc in store.query(collection, [(field, "==", uid)]):
            store.delete(f"{collection}/{doc['id']}")
    store.delete(profile_path(uid))
