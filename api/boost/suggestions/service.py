"""Task ideas from a mentor, and the few Boost offers itself (from what is on the calendar).

Nothing joins the student's tasks unless they add it. "Not now" is private: the mentor isn't told.
"""

from datetime import timedelta

from ..account.models import Preferences
from ..common.clock import iso, local_iso, today
from ..common.notices import add_notice
from ..errors import Forbidden, NotFound
from ..planning.events import events_on
from ..store import Store
from ..tasks.models import TaskIn
from ..tasks.service import Tasks
from . import words
from .models import Answer, Suggestion, SuggestionIn

LOOK_AHEAD_DAYS = 14
BOOST_PREFIX = "b-"


class Suggestions:
    def __init__(self, store: Store, uid: str, profile: dict):
        self.store = store
        self.uid = uid
        self.profile = profile
        self.tz = profile.get("timeZone")
        self.tasks = Tasks(store, uid, self.tz)
        self.language = Preferences.model_validate(profile.get("preferences") or {}).language

    # ---------- reading ----------
    def _mentor_docs(self) -> list[dict]:
        return self.store.query("suggestions", [("studentId", "==", self.uid)])

    def _boost_path(self, key: str = "") -> str:
        base = f"users/{self.uid}/boostSuggestions"
        return f"{base}/{key}" if key else base

    @staticmethod
    def _from_mentor(doc: dict) -> Suggestion:
        return Suggestion(
            id=doc["id"],
            kind="mentor",
            title=doc["title"],
            detail=doc.get("detail"),
            from_name=doc.get("mentorName"),
            list_id=doc.get("listId"),
            minutes=doc.get("minutes"),
            day=doc.get("day"),
            status=doc.get("status", "open"),
            task_id=doc.get("taskId"),
            created_at=doc["createdAt"],
        )

    @staticmethod
    def _from_boost(doc: dict) -> Suggestion:
        return Suggestion(
            id=BOOST_PREFIX + doc["id"],
            kind="boost",
            title=doc["title"],
            list_id=doc.get("listId"),
            minutes=doc.get("minutes"),
            difficulty=doc.get("difficulty"),
            day=doc.get("eventDay"),
            reason=doc.get("reason"),
            status=doc.get("status", "open"),
            task_id=doc.get("taskId"),
            created_at=doc["createdAt"],
        )

    def _spot_ideas(self) -> None:
        """Looks at the coming days' events and keeps one idea per event, the first time it is seen."""
        start = today(self.tz)
        known = {d["id"] for d in self.store.query(self._boost_path())}
        titles = {t.title.lower() for t in self.tasks.all()}
        for n in range(1, LOOK_AHEAD_DAYS + 1):
            day = start + timedelta(days=n)
            for event in events_on(self.store, self.uid, self.tz, day.isoformat()):
                key = event.id.replace("/", "_")
                if key in known or event.all_day:
                    continue
                idea = words.idea_for(event.title, day, self.language)
                if idea is None:
                    continue
                text, minutes, feel, reason = idea
                if text.lower() in titles:
                    continue
                self.store.set(
                    self._boost_path(key),
                    {
                        "eventId": event.id,
                        "eventDay": day.isoformat(),
                        "eventStart": event.start,
                        "title": text,
                        "minutes": minutes,
                        "difficulty": feel,
                        "reason": reason,
                        "listId": "work",
                        "status": "open",
                        "createdAt": iso(),
                    },
                )
                known.add(key)

    def open(self, include: str | None = None) -> list[Suggestion]:
        mentor = [
            self._from_mentor(d) for d in self._mentor_docs() if d.get("status", "open") == "open" or d["id"] == include
        ]
        mentor.sort(key=lambda s: s.created_at, reverse=True)
        self._spot_ideas()
        horizon = (today(self.tz) + timedelta(days=LOOK_AHEAD_DAYS)).isoformat()
        boost = [
            self._from_boost(d)
            for d in self.store.query(self._boost_path())
            if d.get("status") == "open" and today(self.tz).isoformat() < d.get("eventDay", "") <= horizon
        ]
        boost.sort(key=lambda s: s.day or "")
        # One idea from Boost at a time is plenty.
        return mentor + boost[:1]

    def get(self, suggestion_id: str) -> Suggestion:
        if suggestion_id.startswith(BOOST_PREFIX):
            doc = self.store.get(self._boost_path(suggestion_id[len(BOOST_PREFIX) :]))
            if doc is None:
                raise NotFound("suggestion")
            return self._from_boost(doc)
        doc = self.store.get(f"suggestions/{suggestion_id}")
        if doc is None or doc.get("studentId") != self.uid:
            raise NotFound("suggestion")
        return self._from_mentor(doc)

    def _save(self, s: Suggestion, changes: dict) -> None:
        if s.kind == "boost":
            self.store.update(self._boost_path(s.id[len(BOOST_PREFIX) :]), changes)
        else:
            self.store.update(f"suggestions/{s.id}", changes)

    # ---------- answering ----------
    def add(self, suggestion_id: str) -> Answer:
        s = self.get(suggestion_id)
        if s.status == "added" and s.task_id:
            return Answer(suggestion=s, task=self.tasks.get(s.task_id))
        lists = {x.id for x in self.tasks.lists()}
        list_id = s.list_id if s.list_id in lists else None
        if s.kind == "boost":
            doc = self.store.get(self._boost_path(s.id[len(BOOST_PREFIX) :])) or {}
            start = int(doc.get("eventStart", 9 * 60))
            deadline = local_iso(s.day, f"{start // 60:02d}:{start % 60:02d}", self.tz) if s.day else None
            data = TaskIn(
                title=s.title,
                list_id=list_id,
                minutes=s.minutes,
                difficulty=s.difficulty,
                deadline=deadline,
                source="suggestion",
            )
        else:
            data = TaskIn(
                title=s.title,
                notes=s.detail,
                list_id=list_id,
                minutes=s.minutes,
                day=s.day if s.day and s.day >= self.tasks.today else None,
                source="mentor",
            )
        task = self.tasks.create(data)
        self._save(s, {"status": "added", "taskId": task.id, "answeredAt": iso()})
        return Answer(suggestion=self.get(suggestion_id), task=task)

    def not_now(self, suggestion_id: str) -> Answer:
        s = self.get(suggestion_id)
        status = "declined" if s.kind == "boost" else "notNow"
        self._save(s, {"status": status, "answeredAt": iso()})
        if s.kind == "mentor":
            add_notice(
                self.store,
                self.uid,
                "suggestion",
                "{name} suggested: {title}" if s.from_name else "Your mentor suggested: {title}",
                f"/tasks?suggestion={s.id}",
                detail="You chose not now. You can still add it.",
                key=f"suggestion-{s.id}",
                link_label="See the suggestion",
                values={"name": s.from_name or "", "title": s.title},
            )
        return Answer(suggestion=self.get(suggestion_id))

    def undo(self, suggestion_id: str) -> Answer:
        s = self.get(suggestion_id)
        if s.status == "added" and s.task_id:
            task = self.store.get(f"users/{self.uid}/tasks/{s.task_id}")
            if task and task.get("status") in ("todo", "doing"):
                self.store.delete(f"users/{self.uid}/tasks/{s.task_id}")
        if s.kind == "mentor":
            self.store.delete(f"users/{self.uid}/notices/suggestion-{s.id}")
        self._save(s, {"status": "open", "taskId": None, "answeredAt": None})
        return Answer(suggestion=self.get(suggestion_id))


# ---------- the mentor's side ----------
def suggest(store: Store, mentor_uid: str, mentor_name: str, data: SuggestionIn) -> Suggestion:
    links = store.query(
        "mentorLinks",
        [("mentorId", "==", mentor_uid), ("studentId", "==", data.student_id), ("status", "==", "active")],
        limit=1,
    )
    if not links:
        raise Forbidden("You can only suggest tasks to interns you mentor.")
    doc = store.set(
        f"suggestions/{store.new_id()}",
        {
            "studentId": data.student_id,
            "mentorId": mentor_uid,
            "mentorName": mentor_name,
            "title": data.title.strip(),
            "detail": (data.detail or "").strip() or None,
            "listId": data.list_id,
            "minutes": data.minutes,
            "day": data.day,
            "status": "open",
            "createdAt": iso(),
        },
    )
    add_notice(
        store,
        data.student_id,
        "suggestion",
        "{name} suggested a task: {title}",
        "/tasks",
        detail="It only joins your tasks if you add it.",
        link_label="See it in Tasks",
        values={"name": mentor_name, "title": doc["title"]},
    )
    return Suggestions._from_mentor(doc)


def sent_by(store: Store, mentor_uid: str, student_id: str | None = None) -> list[Suggestion]:
    filters = [("mentorId", "==", mentor_uid)]
    if student_id:
        filters.append(("studentId", "==", student_id))
    docs = store.query("suggestions", filters)
    # "Not now" stays private to the intern: the mentor sees it as still waiting.
    items = []
    for d in docs:
        s = Suggestions._from_mentor(d)
        if s.status != "added":
            s.status = "open"
            s.task_id = None
        items.append(s)
    return sorted(items, key=lambda s: s.created_at, reverse=True)
