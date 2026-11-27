"""Daily check-in, mood log, masking, workplace conditions and "what I know about myself".

Everything here is private to the student. Notes are stored encrypted. Old entries are removed after the
number of days the student chose in Settings (see jobs.runner.tidy_old_data).
"""

from collections import Counter
from datetime import date, datetime, time

from ..account.models import Privacy
from ..common.clock import add_days, day_str, iso, now, today, zone
from ..common.secret_text import seal, unseal
from ..errors import BadRequest, NotFound
from ..planning.events import events_on
from ..store import Store
from .models import (
    AREAS,
    MOOD_SCORE,
    Checkin,
    CheckinIn,
    ConditionsIn,
    ConditionsOut,
    ListsIn,
    MaskDay,
    MoodEntry,
    Overview,
    Suggestion,
    Suggestions,
)

DRAINED = ["Open-plan noise", "Bright lights", "Back-to-back meetings", "Last-minute changes"]
HELPED = ["Quiet room", "Headphones", "Working from home"]

# What can help, by area. Shown only when today's check-in is high in that area.
IDEAS = {
    "rest": Suggestion(
        key="rest", title="Take a quiet break", detail="Start a 10-minute rest timer", link="action:rest"
    ),
    "noise": Suggestion(
        key="noise", title="Less noise or light", detail="Quick ideas for your space", link="/support/calm-kit/sensory"
    ),
    "move": Suggestion(key="move", title="Move a task that can wait", detail="Opens Plan My Day", link="/plan"),
    "time": Suggestion(
        key="time",
        title="Email supervisor",
        detail="A ready-to-change email about feeling overwhelmed",
        link="/write?mode=ask&goal=overwhelmed",
    ),
    "burnout": Suggestion(
        key="burnout", title="Burnout resources", detail="From Sapphire", link="/support/resources/autistic-burnout"
    ),
    "calm": Suggestion(key="calm", title="Calm Kit", detail="Steps for a hard moment", link="/support"),
    "help": Suggestion(
        key="help", title="Ask someone for support", detail="Draft a message to your mentor", link="/write?mode=ask"
    ),
}
BY_AREA = {
    "tiredness": ["rest", "move", "time", "burnout"],
    "everyday": ["move", "time", "rest"],
    "thinking": ["rest", "move", "time"],
    "senses": ["noise", "rest", "calm"],
    "feelings": ["calm", "rest", "help"],
    "people": ["rest", "move"],
    "masking": ["rest", "burnout", "help"],
}
ORDER = ["rest", "noise", "move", "time", "burnout", "calm", "help"]
AREA_WORDS = {
    "tiredness": "tiredness",
    "everyday": "difficulty with everyday tasks",
    "thinking": "difficulty thinking",
    "senses": "sensory overload",
    "feelings": "big feelings",
    "people": "need for time alone",
    "masking": "masking",
}
# When several areas are high, the reason names the first of these.
LEAD_ORDER = ["tiredness", "senses", "feelings", "everyday", "thinking", "masking", "people"]
STREAK_NOTE = 5  # days of high masking in a row before Boost mentions it
NOTE_PAUSE_DAYS = 7


class Wellbeing:
    def __init__(self, store: Store, uid: str, profile: dict):
        self.store = store
        self.uid = uid
        self.profile = profile
        self.tz = profile.get("timeZone")
        self.today = day_str(today(self.tz))

    def _path(self, name: str, key: str = "") -> str:
        base = f"users/{self.uid}/{name}"
        return f"{base}/{key}" if key else base

    # ---------- check-in ----------
    def _checkin_docs(self) -> dict[str, dict]:
        return {d["day"]: d for d in self.store.query(self._path("checkins")) if d.get("day")}

    def _to_checkin(self, doc: dict, history: dict[str, dict]) -> Checkin:
        answers = doc.get("answers") or {}
        notes = {k: unseal(v) for k, v in (doc.get("notes") or {}).items() if v}
        return Checkin(
            day=doc["day"],
            answers=answers,
            notes=notes,
            finished_at=doc.get("finishedAt"),
            updated_at=doc.get("updatedAt"),
            above_usual=self._above_usual(doc["day"], answers, history),
            usual={area: round(v, 1) for area, v in self._usual(doc["day"], history).items()},
        )

    @staticmethod
    def _usual(day: str, history: dict[str, dict]) -> dict[str, float]:
        """Each area's average over the 14 days before this one, for areas answered 3 or more times."""
        start = add_days(day, -14)
        past = [d for k, d in history.items() if start <= k < day]
        usual = {}
        for area in AREAS:
            seen = [d["answers"][area] for d in past if (d.get("answers") or {}).get(area) is not None]
            if len(seen) >= 3:
                usual[area] = sum(seen) / len(seen)
        return usual

    def _above_usual(self, day: str, answers: dict, history: dict[str, dict]) -> list[str]:
        usual = self._usual(day, history)
        return [a for a in AREAS if answers.get(a) is not None and a in usual and answers[a] >= usual[a] + 1]

    def checkin(self, day: str | None = None) -> Checkin | None:
        day = day or self.today
        doc = self.store.get(self._path("checkins", day))
        return self._to_checkin(doc, self._checkin_docs()) if doc else None

    def save_checkin(self, data: CheckinIn) -> Checkin:
        path = self._path("checkins", self.today)
        doc = self.store.get(path) or {"day": self.today, "answers": {}, "notes": {}, "createdAt": iso()}
        answers = {**(doc.get("answers") or {}), **data.answers}
        notes = dict(doc.get("notes") or {})
        for area, text in data.notes.items():
            notes[area] = seal(text) if text else None
        doc.update({"answers": answers, "notes": notes, "updatedAt": iso()})
        if data.finished and not doc.get("finishedAt"):
            doc["finishedAt"] = iso()
        self.store.set(path, doc)
        return self.checkin()

    # ---------- masking ----------
    @staticmethod
    def _mask_level(value: int | None) -> str | None:
        if value is None:
            return None
        return "high" if value >= 3 else "some" if value == 2 else "low"

    def masking(self, history: dict[str, dict], days: int = 14) -> list[MaskDay]:
        out = []
        for n in range(days - 1, -1, -1):
            day = add_days(self.today, -n)
            value = ((history.get(day) or {}).get("answers") or {}).get("masking")
            out.append(MaskDay(day=day, level=self._mask_level(value)))
        return out

    @staticmethod
    def streak(days: list[MaskDay]) -> int:
        count = 0
        for d in reversed(days):
            if d.level is None and count == 0:
                continue  # today may not be answered yet
            if d.level != "high":
                break
            count += 1
        return count

    # ---------- suggestions ----------
    def _state(self) -> dict:
        return self.store.get(self._path("wellbeingLists", "state")) or {}

    def _save_state(self, **changes) -> None:
        self.store.set(self._path("wellbeingLists", "state"), {**self._state(), **changes})

    def suggestions(self, checkin: Checkin | None) -> Suggestions:
        if self._state().get("suggestionsHiddenOn") == self.today:
            return Suggestions(show=False, hidden=True)
        if checkin is None:
            return Suggestions(show=False, hidden=False)
        high = sorted(
            (a for a in AREAS if (checkin.answers.get(a) or 0) >= 3),
            key=lambda a: (a not in checkin.above_usual, -(checkin.answers.get(a) or 0), LEAD_ORDER.index(a)),
        )
        if not high:
            return Suggestions(show=False, hidden=False)
        keys = {k for area in high for k in BY_AREA[area]}
        items = [IDEAS[k] for k in ORDER if k in keys][:5]
        lead = high[0]
        if lead in checkin.above_usual:
            reason = f"Your check-in shows more {AREA_WORDS[lead]} than usual. These are optional."
        else:
            reason = f"Your check-in shows a lot of {AREA_WORDS[lead]} today. These are optional."
        return Suggestions(show=True, hidden=False, reason=reason, items=items)

    def hide_suggestions(self, hidden: bool) -> None:
        self._save_state(suggestionsHiddenOn=self.today if hidden else None)

    def hide_masking_note(self, hidden: bool) -> None:
        self._save_state(maskingNoteHiddenUntil=add_days(self.today, NOTE_PAUSE_DAYS) if hidden else None)

    # ---------- moods ----------
    MOOD_DAYS = 30  # how far back the mood log goes

    def moods(self, days: int = MOOD_DAYS) -> list[MoodEntry]:
        """One mood per day: the latest one, if an older version of Boost kept more than one."""
        since = add_days(self.today, -days)
        latest: dict[str, dict] = {}
        for d in self.store.query(self._path("moods")):
            day = d.get("day", "")
            if day > since and (day not in latest or d.get("at", "") > latest[day].get("at", "")):
                latest[day] = d
        return sorted((MoodEntry.model_validate(d) for d in latest.values()), key=lambda m: m.at)

    def log_mood(self, mood: str, day: str | None = None) -> MoodEntry:
        """There is one mood entry per day. Logging again on the same day changes that day's entry.
        An earlier day in the mood log can be filled in too; it is kept as noon that day."""
        moment = now()
        this_day = moment.astimezone(zone(self.tz)).date().isoformat()
        day = day or this_day
        if day > this_day:
            raise BadRequest("You can't log a mood for a day that hasn't come yet.", "future_day")
        if day <= add_days(this_day, -self.MOOD_DAYS):
            raise BadRequest("Pick a day in the last 30 days.", "too_old")
        if day != this_day:
            moment = datetime.combine(date.fromisoformat(day), time(12), tzinfo=zone(self.tz))
        same_day = sorted(
            (d for d in self.store.query(self._path("moods")) if d.get("day") == day), key=lambda d: d.get("at", "")
        )
        if same_day:
            keep = same_day[-1]
            for extra in same_day[:-1]:
                self.store.delete(self._path("moods", extra["id"]))
            doc = self.store.update(self._path("moods", keep["id"]), {"mood": mood, "at": iso(moment)})
            return MoodEntry.model_validate({**doc, "changed": True, "was": keep.get("mood")})
        doc = self.store.set(
            self._path("moods", self.store.new_id()),
            {"mood": mood, "at": iso(moment), "day": day, "createdAt": iso(moment)},
        )
        return MoodEntry.model_validate(doc)

    def delete_mood(self, mood_id: str) -> None:
        if self.store.get(self._path("moods", mood_id)) is None:
            raise NotFound("mood")
        self.store.delete(self._path("moods", mood_id))

    def mood_pattern(self, moods: list[MoodEntry]) -> dict | None:
        """Was mood lower on busy days (3 or more meetings)? Only said when there's enough to go on."""
        by_day: dict[str, list[int]] = {}
        for m in moods:
            by_day.setdefault(m.day, []).append(MOOD_SCORE[m.mood])
        if len(by_day) < 5:
            return None
        average = {d: sum(v) / len(v) for d, v in by_day.items()}
        busy = [d for d in average if sum(1 for e in events_on(self.store, self.uid, self.tz, d) if not e.all_day) >= 3]
        quiet = [d for d in average if d not in busy]
        if len(busy) < 2 or len(quiet) < 2:
            return None
        quiet_avg = sum(average[d] for d in quiet) / len(quiet)
        lower = sum(1 for d in busy if average[d] < quiet_avg)
        if lower * 3 < len(busy) * 2:  # at least two out of three busy days
            return None
        return {"kind": "meetings", "lower": lower, "of": len(busy)}

    # ---------- workplace conditions ----------
    def _options(self) -> dict:
        return self.store.get(self._path("wellbeingLists", "conditions")) or {}

    def conditions(self) -> ConditionsOut:
        extra = self._options()
        today_doc = self.store.get(self._path("conditions", self.today)) or {}
        month = self.today[:7]
        drained: Counter[str] = Counter()
        helped: Counter[str] = Counter()
        for doc in self.store.query(self._path("conditions")):
            if doc.get("day", "")[:7] == month:
                drained.update(set(doc.get("drained") or []))
                helped.update(set(doc.get("helped") or []))
        return ConditionsOut(
            drained_options=DRAINED + [x for x in extra.get("drained", []) if x not in DRAINED],
            helped_options=HELPED + [x for x in extra.get("helped", []) if x not in HELPED],
            today=ConditionsIn(drained=today_doc.get("drained") or [], helped=today_doc.get("helped") or []),
            month_drained=drained.most_common(1)[0] if drained else None,
            month_helped=helped.most_common(1)[0] if helped else None,
        )

    def set_conditions(self, data: ConditionsIn) -> ConditionsOut:
        self.store.set(
            self._path("conditions", self.today),
            {"day": self.today, "drained": data.drained, "helped": data.helped, "createdAt": iso()},
        )
        return self.conditions()

    def add_option(self, name: str, kind: str) -> ConditionsOut:
        name = " ".join(name.split())
        extra = self._options()
        items = list(extra.get(kind, []))
        if name and name not in items and name not in (DRAINED if kind == "drained" else HELPED):
            items.append(name)
        self.store.set(self._path("wellbeingLists", "conditions"), {**extra, kind: items[-20:]})
        # A new one is also ticked for today, since that's why it was added.
        current = self.conditions().today
        chosen = getattr(current, kind)
        if name not in chosen:
            chosen.append(name)
        return self.set_conditions(current)

    # ---------- what I know about myself ----------
    def lists(self) -> tuple[list[str], list[str]]:
        doc = self.store.get(self._path("wellbeingLists", "self")) or {}
        return doc.get("helps") or [], doc.get("stresses") or []

    def set_lists(self, data: ListsIn) -> tuple[list[str], list[str]]:
        self.store.set(
            self._path("wellbeingLists", "self"), {"helps": data.helps, "stresses": data.stresses, "updatedAt": iso()}
        )
        return data.helps, data.stresses

    # ---------- the page ----------
    def overview(self) -> Overview:
        history = self._checkin_docs()
        checkin = self._to_checkin(history[self.today], history) if self.today in history else None
        masking = self.masking(history)
        moods = self.moods()
        helps, stresses = self.lists()
        hidden_until = self._state().get("maskingNoteHiddenUntil")
        return Overview(
            today=self.today,
            checkin=checkin,
            suggestions=self.suggestions(checkin),
            masking=masking,
            masking_streak=self.streak(masking),
            masking_note_hidden=bool(hidden_until and hidden_until > self.today),
            moods=moods,
            mood_pattern=self.mood_pattern(moods),
            conditions=self.conditions(),
            helps=helps,
            stresses=stresses,
            keep_days=Privacy.model_validate(self.profile.get("privacy") or {}).checkins_days,
        )

    def delete_all(self) -> int:
        removed = 0
        for name in ("checkins", "moods", "maskDays", "conditions", "wellbeingLists"):
            for doc in self.store.query(self._path(name)):
                self.store.delete(self._path(name, doc["id"]))
                removed += 1
        return removed


def checkin_finished(store: Store, uid: str, day: str) -> bool:
    doc = store.get(f"users/{uid}/checkins/{day}")
    return bool(doc and doc.get("finishedAt"))
