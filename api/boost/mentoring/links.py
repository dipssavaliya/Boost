"""Connecting an intern with a mentor. The intern invites; the mentor accepts. Either can end it."""

import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends
from pydantic import EmailStr, Field

from ..account.service import load_profile, profile_path
from ..auth import CurrentUser, current_user
from ..common.clock import iso, now, parse_iso
from ..common.model import ApiModel
from ..common.notices import add_notice
from ..errors import BadRequest, Forbidden, NotFound
from ..store import Store, get_store

router = APIRouter(prefix="/api/mentor-links", tags=["mentoring"])


class MentorLink(ApiModel):
    id: str
    student_id: str
    student_name: str
    student_email: str | None = None
    mentor_id: str | None = None
    mentor_name: str
    mentor_email: str
    status: str
    created_at: str


class InviteIn(ApiModel):
    email: EmailStr
    name: str | None = Field(default=None, max_length=80)


def links_for(store: Store, uid: str, email: str) -> list[dict]:
    found = {d["id"]: d for d in store.query("mentorLinks", [("studentId", "==", uid)])}
    for d in store.query("mentorLinks", [("mentorId", "==", uid)]):
        found[d["id"]] = d
    if email:
        for d in store.query("mentorLinks", [("mentorEmail", "==", email.lower())]):
            found[d["id"]] = d
    return sorted(found.values(), key=lambda d: d.get("createdAt", ""), reverse=True)


def active_students(store: Store, mentor_uid: str) -> list[dict]:
    return store.query("mentorLinks", [("mentorId", "==", mentor_uid), ("status", "==", "active")])


def mentor_of(store: Store, student_uid: str) -> dict | None:
    links = store.query("mentorLinks", [("studentId", "==", student_uid), ("status", "==", "active")], limit=1)
    return links[0] if links else None


@router.get("", response_model=list[MentorLink])
def list_links(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    return links_for(store, user.uid, user.email)


@router.post("", response_model=MentorLink, status_code=201)
def invite(data: InviteIn, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    profile = load_profile(store, user)
    email = data.email.lower()
    if email == (user.email or "").lower():
        raise BadRequest("Please enter your mentor's email, not your own.")
    for link in store.query("mentorLinks", [("studentId", "==", user.uid)]):
        if link.get("status") in ("active", "pending"):
            raise BadRequest("You already have a mentor connection. End it first to invite someone else.")
    mentor = next(iter(store.query("users", [("email", "==", email)], limit=1)), None)
    doc = store.set(
        f"mentorLinks/{store.new_id()}",
        {
            "studentId": user.uid,
            "studentName": profile.name,
            "studentEmail": user.email,
            "mentorId": None,
            "mentorName": (data.name or "").strip() or (mentor or {}).get("name") or email,
            "mentorEmail": email,
            "status": "pending",
            "createdAt": iso(),
        },
    )
    if mentor:
        add_notice(
            store,
            mentor["id"],
            "mentor",
            "{name} asked you to be their mentor",
            "/mentor",
            detail="You'll only see what they choose to send you.",
            link_label="Look at the request",
            values={"name": profile.name},
        )
    return doc


@router.post("/{link_id}/accept", response_model=MentorLink)
def accept(link_id: str, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    profile = load_profile(store, user)
    link = store.get(f"mentorLinks/{link_id}")
    if link is None:
        raise NotFound("request")
    if link.get("mentorEmail") != (user.email or "").lower():
        raise Forbidden("This request was sent to someone else.")
    if profile.role != "mentor":
        store.update(profile_path(user.uid), {"role": "mentor", "mentorVerified": "invite", "mentorVerifiedAt": iso()})
    doc = store.update(
        f"mentorLinks/{link_id}",
        {"status": "active", "mentorId": user.uid, "mentorName": profile.name, "acceptedAt": iso()},
    )
    add_notice(
        store,
        link["studentId"],
        "mentor",
        "{name} is now your mentor",
        "/settings/privacy",
        detail="They only see the reports you choose to send.",
        link_label="See privacy settings",
        values={"name": profile.name},
    )
    return doc


@router.delete("/{link_id}", status_code=204)
def end(link_id: str, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    link = store.get(f"mentorLinks/{link_id}")
    if link is None:
        raise NotFound("connection")
    if (
        user.uid not in (link.get("studentId"), link.get("mentorId"))
        and link.get("mentorEmail") != (user.email or "").lower()
    ):
        raise Forbidden()
    store.delete(f"mentorLinks/{link_id}")


# ---------- connecting with a code ----------
CODE_DAYS = 7
CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I, so it's easy to read out


class Code(ApiModel):
    code: str
    expires_at: str


class CodeIn(ApiModel):
    code: str = Field(min_length=4, max_length=12)


@router.post("/code", response_model=Code, status_code=201)
def make_code(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    """The intern makes a short code and gives it to their mentor. It works once, for 7 days."""
    profile = load_profile(store, user)
    for link in store.query("mentorLinks", [("studentId", "==", user.uid)]):
        if link.get("status") == "active":
            raise BadRequest("You already have a mentor connection. End it first to connect someone else.")
    for old in store.query("mentorCodes", [("studentId", "==", user.uid)]):
        store.delete(f"mentorCodes/{old['id']}")
    code = "".join(secrets.choice(CODE_LETTERS) for _ in range(6))
    expires = iso(now() + timedelta(days=CODE_DAYS))
    store.set(
        f"mentorCodes/{code}",
        {
            "studentId": user.uid,
            "studentName": profile.name,
            "studentEmail": user.email,
            "expiresAt": expires,
            "createdAt": iso(),
        },
    )
    return Code(code=code, expires_at=expires)


@router.post("/join", response_model=MentorLink, status_code=201)
def join_with_code(data: CodeIn, user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)):
    """The mentor types the intern's code. The connection is active straight away."""
    profile = load_profile(store, user)
    code = data.code.strip().upper().replace(" ", "").replace("-", "")
    doc = store.get(f"mentorCodes/{code}")
    if doc is None or parse_iso(doc["expiresAt"]) < now():
        raise BadRequest(
            "That code doesn't work. Codes work once and for 7 days. Ask your intern for a new one.", "bad_code"
        )
    if doc["studentId"] == user.uid:
        raise BadRequest("This is your own code. Give it to your mentor instead.")
    for link in store.query("mentorLinks", [("studentId", "==", doc["studentId"])]):
        if link.get("status") in ("active", "pending"):
            store.delete(f"mentorLinks/{link['id']}")
    link = store.set(
        f"mentorLinks/{store.new_id()}",
        {
            "studentId": doc["studentId"],
            "studentName": doc.get("studentName", ""),
            "studentEmail": doc.get("studentEmail"),
            "mentorId": user.uid,
            "mentorName": profile.name,
            "mentorEmail": (user.email or "").lower(),
            "status": "active",
            "createdAt": iso(),
            "acceptedAt": iso(),
        },
    )
    store.delete(f"mentorCodes/{code}")
    if profile.role != "mentor":
        store.update(profile_path(user.uid), {"role": "mentor", "mentorVerified": "invite", "mentorVerifiedAt": iso()})
    add_notice(
        store,
        doc["studentId"],
        "mentor",
        "{name} is now your mentor",
        "/settings/privacy",
        detail="They only see the reports you choose to send.",
        link_label="See privacy settings",
        values={"name": profile.name},
    )
    return link
