"""The mentor's side: the interns they mentor and the weekly reports those interns share.

A mentor only ever sees what an intern chose to send. Tasks, calendar, check-ins, moods, meetings and
captures stay private.
"""

from fastapi import APIRouter, Depends

from ..account.service import load_profile
from ..auth import CurrentUser, current_user
from ..common.clock import iso
from ..common.model import ApiModel
from ..common.secret_text import unseal
from ..errors import Forbidden, NotFound
from ..store import Store, get_store

router = APIRouter(prefix="/api/mentor", tags=["mentoring"])


class Student(ApiModel):
    id: str
    name: str
    since: str


class ReportLine(ApiModel):
    id: str
    student_name: str
    week_start: str
    sent_at: str
    read_at: str | None = None


class Report(ReportLine):
    markdown: str


class Overview(ApiModel):
    students: list[Student]
    reports: list[ReportLine]


def _mentor(
    user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)
) -> tuple[CurrentUser, Store, dict]:
    profile = load_profile(store, user)
    return user, store, profile.model_dump()


def _students(store: Store, uid: str) -> list[dict]:
    return store.query("mentorLinks", [("mentorId", "==", uid), ("status", "==", "active")])


@router.get("", response_model=Overview)
def overview(ctx=Depends(_mentor)):
    user, store, _ = ctx
    students = [
        Student(id=s["studentId"], name=s.get("studentName", ""), since=s.get("acceptedAt") or s.get("createdAt", ""))
        for s in _students(store, user.uid)
    ]
    reports = sorted(
        store.query("sharedReports", [("mentorId", "==", user.uid)]), key=lambda d: d.get("sentAt", ""), reverse=True
    )
    return Overview(
        students=sorted(students, key=lambda s: s.name.lower()),
        reports=[
            ReportLine(
                id=d["id"],
                student_name=d.get("studentName", ""),
                week_start=d.get("weekStart", ""),
                sent_at=d.get("sentAt", ""),
                read_at=d.get("readAt"),
            )
            for d in reports
        ][:30],
    )


@router.get("/reports/{report_id}", response_model=Report)
def read_report(report_id: str, ctx=Depends(_mentor)):
    user, store, _ = ctx
    doc = store.get(f"sharedReports/{report_id}")
    if doc is None:
        raise NotFound("report")
    if doc.get("mentorId") != user.uid:
        raise Forbidden("This report was shared with someone else.")
    if not doc.get("readAt"):
        doc = store.update(f"sharedReports/{report_id}", {"readAt": iso()})
    return Report(
        id=doc["id"],
        student_name=doc.get("studentName", ""),
        week_start=doc.get("weekStart", ""),
        sent_at=doc.get("sentAt", ""),
        read_at=doc.get("readAt"),
        markdown=unseal(doc.get("markdown")) or "",
    )
