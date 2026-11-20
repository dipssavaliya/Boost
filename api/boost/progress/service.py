"""Evening review, Progress (insights, days used, trophies, milestones) and the weekly report.

Nothing is ever "late" here and missing a day never takes anything away.
"""

from collections import Counter
from datetime import timedelta

from ..account.service import active_mentor
from ..common.clock import add_days, iso, now, parse_day, parse_iso, zone
from ..common.language import fill, language_of
from ..common.notices import add_notice
from ..common.secret_text import seal, unseal
from ..errors import BadRequest, NotFound
from ..focus.service import Focus
from ..jobs import mail
from ..planning.events import PROVIDER_NAMES, events_on
from ..planning.service import Planner
from ..store import Store
from ..tasks.service import Tasks
from .models import (
    Bar,
    EveningReview,
    Insight,
    Milestone,
    MilestoneChange,
    MilestoneIn,
    Overview,
    Reflection,
    ReflectionIn,
    ReportData,
    SharedReport,
    StepsLeft,
    Tomorrow,
    TomorrowEvent,
    Trophy,
)

MIN_SESSION_SECONDS = 5 * 60
# The evening review keeps showing the day just lived until this hour of the night.
EVENING_UNTIL_HOUR = 4
TROPHIES = [
    ("first-checkin", "First check-in", "wellbeing", None),
    ("first-week", "First full week", "trophy", None),
    ("focus-10", "10 focus sessions", "timer", 10),
    ("focus-25", "25 focus sessions", "timer", 25),
    ("tasks-50", "50 tasks done", "check", 50),
    ("shared-report", "Shared a report", "send", None),
    ("focus-50", "50 focus sessions", "timer", 50),
]


class Progress:
    def __init__(self, store: Store, uid: str, profile: dict):
        self.store = store
        self.uid = uid
        self.profile = profile
        self.tz = profile.get("timeZone")
        self.tasks = Tasks(store, uid, self.tz)
        self.today = self.tasks.today

    # ---------- small helpers ----------
    def _local_day(self, iso_text: str | None) -> str | None:
        if not iso_text:
            return None
        return parse_iso(iso_text).astimezone(zone(self.tz)).date().isoformat()

    def _done_by_day(self) -> Counter[str]:
        days: Counter[str] = Counter()
        for t in self.tasks.all():
            if t.status == "done":
                day = self._local_day(t.done_at)
                if day:
                    days[day] += 1
        return days

    def _sessions(self) -> list[dict]:
        focus = Focus(self.store, self.uid, self.profile)
        out = []
        for doc in self.store.query(f"users/{self.uid}/focusSessions"):
            used = focus.used_seconds(doc)
            if used >= MIN_SESSION_SECONDS:
                out.append({**doc, "used": used})
        return out

    def _checkin_done(self, day: str) -> bool:
        doc = self.store.get(f"users/{self.uid}/checkins/{day}")
        return bool(doc and doc.get("finishedAt"))

    def streak(self) -> int:
        """Days in a row Boost was opened. Weekends only count when used; they never break a run."""
        active = set(self.profile.get("activeDays") or [])
        active.add(self.today)
        count = 0
        day = parse_day(self.today)
        for _ in range(400):
            key = day.isoformat()
            if key in active:
                count += 1
            elif day.weekday() < 5:
                break
            day -= timedelta(days=1)
        return count

    # ---------- evening review ----------
    def _reflection(self, day: str) -> Reflection:
        doc = self.store.get(f"users/{self.uid}/reviews/{day}") or {}
        return Reflection(
            feeling=doc.get("feeling"),
            went_well=unseal(doc.get("wentWell")),
            hard=unseal(doc.get("hard")),
            tomorrow_note=unseal(doc.get("tomorrowNote")),
            finished_at=doc.get("finishedAt"),
        )

    def review_day(self) -> str:
        """The day the evening review is about. Until 4 AM it is still the day before, so a review
        opened after midnight shows the day just lived, not the new empty one."""
        local = now().astimezone(zone(self.tz))
        return add_days(self.today, -1) if local.hour < EVENING_UNTIL_HOUR else self.today

    def evening(self) -> EveningReview:
        day = self.review_day()
        self.tasks.roll_forward()
        items = self.tasks.all()
        done = [t for t in items if t.status == "done" and self._local_day(t.done_at) == day]
        done_titles = [t.title for t in sorted(done, key=lambda t: t.done_at or "")]
        if self._checkin_done(day):
            done_titles.insert(0, "Morning check-in")
        # After midnight the day's unfinished tasks have already moved to the new day ("Moved from").
        on_today = [
            t
            for t in items
            if t.status in ("todo", "doing")
            and (t.day == day or (day != self.today and t.day == self.today and t.moved_from == day))
        ]
        in_progress = [t for t in items if t.status == "doing"]

        def steps(t) -> StepsLeft:
            return StepsLeft(
                id=t.id,
                title=t.title,
                steps_done=sum(s.done for s in t.steps),
                steps=len(t.steps),
                start_minute=t.start_minute if t.when == "timed" else None,
            )

        focus = Focus(self.store, self.uid, self.profile)
        plan = Planner(self.tasks).plan(day)
        planned_breaks = sum(1 for b in plan.blocks if b.kind in ("break", "rest"))
        tomorrow = add_days(day, 1)
        events = [
            TomorrowEvent(start=e.start, title=e.title, source=PROVIDER_NAMES.get(e.provider, e.provider))
            for e in events_on(self.store, self.uid, self.tz, tomorrow)
            if not e.all_day
        ]
        moving_ids = {t.id for t in on_today}
        next_tasks = [
            t for t in items if t.day == tomorrow and t.status in ("todo", "doing") and t.id not in moving_ids
        ]
        mentor = active_mentor(self.store, self.uid)
        return EveningReview(
            day=day,
            tasks_done=len(done_titles),
            focus_minutes=round(focus.focus_seconds(day) / 60),
            breaks_taken=focus.rests_taken(day),
            breaks_planned=planned_breaks,
            done=done_titles,
            in_progress=[steps(t) for t in in_progress],
            moving=[steps(t) for t in on_today],
            reflection=self._reflection(day),
            tomorrow=Tomorrow(
                day=tomorrow,
                events=sorted(events, key=lambda e: e.start),
                # Today's unfinished tasks join tomorrow by themselves, so they count too.
                tasks=len(next_tasks) + len(moving_ids),
                minutes=sum((t.total_minutes or 30) for t in next_tasks + on_today),
            ),
            streak=self.streak(),
            has_mentor=mentor is not None,
            mentor_name=mentor["name"] if mentor else None,
        )

    def save_reflection(self, data: ReflectionIn) -> EveningReview:
        day = self.review_day()
        path = f"users/{self.uid}/reviews/{day}"
        doc = self.store.get(path) or {"day": day, "createdAt": iso()}
        fields = data.model_fields_set
        if "feeling" in fields:
            doc["feeling"] = data.feeling
        for name, key in (("went_well", "wentWell"), ("hard", "hard"), ("tomorrow_note", "tomorrowNote")):
            if name in fields:
                value = (getattr(data, name) or "").strip()
                doc[key] = seal(value) if value else None
        if data.finish:
            doc["finishedAt"] = iso()
        doc["updatedAt"] = iso()
        self.store.set(path, doc)
        return self.evening()

    # ---------- progress page ----------
    def _bars(self, range_name: str) -> list[Bar]:
        done = self._done_by_day()
        today_d = parse_day(self.today)
        if range_name == "week":
            monday = today_d - timedelta(days=today_d.weekday())
            days = [monday + timedelta(days=i) for i in range(7)]
            days = [d for d in days if d.weekday() < 5 or done.get(d.isoformat())]
            return [
                Bar(
                    label=d.strftime("%a"),
                    start=d.isoformat(),
                    value=None if d > today_d else done.get(d.isoformat(), 0),
                )
                for d in days
            ]
        if range_name == "month":
            first = today_d.replace(day=1)
            start = first - timedelta(days=first.weekday())
            bars = []
            week = start
            while week <= today_d and len(bars) < 6:
                total = sum(done.get((week + timedelta(days=i)).isoformat(), 0) for i in range(7))
                bars.append(Bar(label=week.isoformat(), start=week.isoformat(), value=total))
                week += timedelta(days=7)
            return bars
        start_day = parse_day(self._start_day())
        start = start_day - timedelta(days=start_day.weekday())
        bars = []
        block = start
        while block <= today_d:
            total = sum(done.get((block + timedelta(days=i)).isoformat(), 0) for i in range(14))
            bars.append(Bar(label=block.isoformat(), start=block.isoformat(), value=total))
            block += timedelta(days=14)
        return bars[-12:]

    def _start_day(self) -> str:
        created = self._local_day(self.profile.get("createdAt"))
        first_task = min((self._local_day(t.created_at) or self.today for t in self.tasks.all()), default=self.today)
        return min(d for d in (created, first_task, self.today) if d)

    def _insights(self, range_name: str, bars: list[Bar], milestones: list[Milestone]) -> list[Insight]:
        today_d = parse_day(self.today)
        if range_name == "week":
            since = (today_d - timedelta(days=today_d.weekday())).isoformat()
        elif range_name == "month":
            since = today_d.replace(day=1).isoformat()
        else:
            since = self._start_day()
        done = sum(v for d, v in self._done_by_day().items() if d >= since)
        sessions = [s for s in self._sessions() if s.get("day", "") >= since]
        out = [
            Insight(
                kind="totals",
                values={
                    "period": range_name,
                    "tasks": done,
                    "sessions": len(sessions),
                    "minutes": round(sum(s["used"] for s in sessions) / 60),
                    "since": since,
                },
            )
        ]
        if range_name == "week":
            by_hour: Counter[int] = Counter()
            for s in sessions:
                local = parse_iso(s["startedAt"]).astimezone(zone(self.tz))
                by_hour[local.hour] += s["used"]
            if len(sessions) >= 3 and by_hour:
                best = max(range(24), key=lambda h: by_hour.get(h, 0) + by_hour.get(h + 1, 0))
                out.append(Insight(kind="best-hours", values={"from": best * 60, "to": (best + 2) * 60}))
            finished = [s for s in self._sessions() if s.get("outcome") == "done" and s.get("plannedMinutes")]
            common = Counter(s["plannedMinutes"] for s in finished).most_common(1)
            if common and common[0][1] >= 3:
                planned = common[0][0]
                same = [s["used"] / 60 for s in finished if s["plannedMinutes"] == planned]
                actual = round(sum(same) / len(same) / 5) * 5
                if actual >= planned * 1.2:
                    out.append(Insight(kind="estimates", values={"planned": planned, "actual": actual}))
        elif range_name == "month":
            # Only whole weeks count: from the first Monday on or after the start, up to last week.
            started = self._start_day()
            values = [b.value for b in bars if b.value is not None and started <= b.start <= self.today]
            full = values[:-1]
            if len(full) >= 2 and max(full) > 0:
                low, high = min(full), max(full)
                kind = "steady" if high - low <= max(4, high * 0.35) else "uneven"
                out.append(Insight(kind=kind, values={"min": low, "max": high}))
        else:
            ordered = sorted(sessions, key=lambda s: s.get("startedAt", ""))
            if len(ordered) >= 10:
                head = ordered[:5]
                tail = ordered[-5:]
                first = round(sum(s["used"] for s in head) / len(head) / 60 / 5) * 5
                last = round(sum(s["used"] for s in tail) / len(tail) / 60 / 5) * 5
                if last > first:
                    out.append(Insight(kind="growth", values={"from": first, "to": last}))
            if milestones:
                upcoming = next((m for m in milestones if not m.done), None)
                out.append(
                    Insight(
                        kind="milestones",
                        values={
                            "done": sum(m.done for m in milestones),
                            "total": len(milestones),
                            "next": upcoming.title if upcoming else None,
                        },
                    )
                )
        return out

    def _days(self) -> list[dict]:
        active = set(self.profile.get("activeDays") or []) | {self.today}
        out = []
        for n in range(13, -1, -1):
            d = parse_day(self.today) - timedelta(days=n)
            out.append({"day": d.isoformat(), "used": d.isoformat() in active, "weekend": d.weekday() >= 5})
        return out

    def trophies(self) -> list[Trophy]:
        sessions = len(self._sessions())
        tasks_done = sum(self._done_by_day().values())
        active = set(self.profile.get("activeDays") or [])
        full_week = False
        for day in active:
            d = parse_day(day)
            if d.weekday() == 0 and all((d + timedelta(days=i)).isoformat() in active for i in range(5)):
                full_week = True
                break
        checkin = any(d.get("finishedAt") for d in self.store.query(f"users/{self.uid}/checkins"))
        shared = bool(self.store.query("sharedReports", [("studentId", "==", self.uid)], limit=1))
        state = {
            "first-checkin": (checkin, None),
            "first-week": (full_week, None),
            "focus-10": (sessions >= 10, sessions),
            "focus-25": (sessions >= 25, sessions),
            "focus-50": (sessions >= 50, sessions),
            "tasks-50": (tasks_done >= 50, tasks_done),
            "shared-report": (shared, None),
        }
        earned, next_one = [], None
        for key, title, icon, goal in TROPHIES:
            got, count = state[key]
            if got:
                earned.append(Trophy(key=key, title=title, icon=icon, earned=True))
            elif next_one is None and goal:
                next_one = Trophy(key=key, title=title, icon=icon, earned=False, count=count, goal=goal)
        return earned + ([next_one] if next_one else [])

    # ---------- milestones ----------
    def _milestones_path(self, mid: str = "") -> str:
        base = f"users/{self.uid}/milestones"
        return f"{base}/{mid}" if mid else base

    def milestones(self) -> list[Milestone]:
        docs = self.store.query(self._milestones_path())
        if not docs and not self.profile.get("milestonesSeeded"):
            start = self._start_day()
            docs = [
                self.store.set(
                    self._milestones_path(self.store.new_id()),
                    {"title": "Started the internship", "day": start, "done": True, "createdAt": iso()},
                )
            ]
            self.store.update(f"users/{self.uid}", {"milestonesSeeded": True})
        return sorted((Milestone.model_validate(d) for d in docs), key=lambda m: (m.day, m.title))

    def add_milestone(self, data: MilestoneIn) -> list[Milestone]:
        self.milestones()
        self.store.set(
            self._milestones_path(self.store.new_id()),
            {"title": data.title, "day": data.day, "done": data.day < self.today, "createdAt": iso()},
        )
        return self.milestones()

    def change_milestone(self, mid: str, change: MilestoneChange) -> list[Milestone]:
        if self.store.get(self._milestones_path(mid)) is None:
            raise NotFound("milestone")
        updates = change.to_doc(exclude_none=True)
        if updates:
            self.store.update(self._milestones_path(mid), updates)
        return self.milestones()

    def delete_milestone(self, mid: str) -> list[Milestone]:
        if self.store.get(self._milestones_path(mid)) is None:
            raise NotFound("milestone")
        self.store.delete(self._milestones_path(mid))
        return self.milestones()

    def overview(self, range_name: str) -> Overview:
        bars = self._bars(range_name)
        milestones = self.milestones()
        return Overview(
            range=range_name,
            today=self.today,
            bars=bars,
            insights=self._insights(range_name, bars, milestones),
            streak=self.streak(),
            days=self._days(),
            trophies=self.trophies(),
            milestones=milestones,
        )

    # ---------- weekly report ----------
    def report(self) -> ReportData:
        today_d = parse_day(self.today)
        monday = (today_d - timedelta(days=today_d.weekday())).isoformat()
        items = self.tasks.all()
        done = [t for t in items if t.status == "done" and (self._local_day(t.done_at) or "") >= monday]
        doing = [t for t in items if t.status == "doing"]
        horizon = add_days(self.today, 7)
        coming = []
        for t in items:
            if t.status not in ("todo", "doing"):
                continue
            due = self._local_day(t.deadline) if t.deadline else None
            if due and self.today < due <= horizon:
                coming.append({"title": t.title, "due": due})
            elif t.day and self.today < t.day <= horizon and t.status == "todo":
                coming.append({"title": t.title, "due": None, "day": t.day})
        checkins = [d for d in self.store.query(f"users/{self.uid}/checkins") if d.get("day", "") >= monday]
        tired = [d["answers"]["tiredness"] for d in checkins if (d.get("answers") or {}).get("tiredness") is not None]
        wellbeing = None
        if checkins:
            avg = sum(tired) / len(tired) if tired else None
            energy = None if avg is None else "good" if avg <= 1 else "steady" if avg < 2.5 else "low"
            wellbeing = {"checkins": len(checkins), "energy": energy}
        mentor = active_mentor(self.store, self.uid)
        return ReportData(
            student=self.profile.get("name") or "",
            week_start=monday,
            done=[t.title for t in sorted(done, key=lambda t: t.done_at or "")],
            in_progress=[
                StepsLeft(id=t.id, title=t.title, steps_done=sum(s.done for s in t.steps), steps=len(t.steps))
                for t in doing
            ],
            next_week=sorted(coming, key=lambda c: c.get("due") or c.get("day") or "")[:12],
            help=[],
            wellbeing=wellbeing,
            mentor_name=mentor["name"] if mentor else None,
        )

    def share(self, markdown: str, week_start: str) -> SharedReport:
        mentor = active_mentor(self.store, self.uid)
        if mentor is None:
            raise BadRequest(
                "Connect your mentor first (Settings, Privacy). Then you can share reports with them.", "no_mentor"
            )
        name = self.profile.get("name") or "Your intern"
        doc = self.store.set(
            f"sharedReports/{self.store.new_id()}",
            {
                "studentId": self.uid,
                "studentName": name,
                "mentorId": mentor["id"],
                "mentorName": mentor["name"],
                "weekStart": week_start,
                "markdown": seal(markdown),
                "sentAt": iso(),
                "readAt": None,
            },
        )
        values = {"name": name, "date": week_start}
        add_notice(
            self.store,
            mentor["id"],
            "report",
            "{name} shared a weekly update",
            f"/mentor/reports/{doc['id']}",
            detail="Week of {date}",
            key=f"report-{doc['id']}",
            link_label="Read it",
            values=values,
        )
        mentor_profile = self.store.get(f"users/{mentor['id']}") or {}
        language = language_of(mentor_profile)
        mail.send(
            mentor_profile.get("email") or mentor.get("email") or "",
            fill("{name} shared a weekly update", values, language),
            fill("Week of {date}", values, language) + ".",
            f"/mentor/reports/{doc['id']}",
            language=language,
            footer=False,
        )
        return SharedReport(id=doc["id"], week_start=week_start, sent_at=doc["sentAt"], to_name=mentor["name"])

    def shared(self) -> list[SharedReport]:
        docs = self.store.query("sharedReports", [("studentId", "==", self.uid)])
        return [
            SharedReport(
                id=d["id"],
                week_start=d["weekStart"],
                sent_at=d["sentAt"],
                read_at=d.get("readAt"),
                to_name=d.get("mentorName", ""),
            )
            for d in sorted(docs, key=lambda d: d.get("sentAt", ""), reverse=True)
        ]
