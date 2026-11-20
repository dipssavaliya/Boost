"""Built-in rules that work with no outside service. Simpler results, but always available."""

import re
from datetime import date, timedelta

STEP_TEMPLATES: list[tuple[tuple[str, ...], list[tuple[str, int, str]]]] = [
    (
        ("email", "reply", "message", "respond", "answer", "write to"),
        [
            ("Read the message carefully", 5, "easy"),
            ("Note what you need to answer", 5, "easy"),
            ("Draft a short reply", 15, "medium"),
            ("Read it once for tone, then send", 5, "easy"),
        ],
    ),
    (
        ("meeting", "presentation", "demo", "talk", "talking points", "slides"),
        [
            ("Write down the goal in one sentence", 10, "easy"),
            ("List the main points", 20, "medium"),
            ("Prepare notes or slides", 40, "medium"),
            ("Practise once out loud", 15, "medium"),
        ],
    ),
    (
        ("report", "document", "docs", "write", "essay", "summary", "update"),
        [
            ("Collect what you need", 15, "easy"),
            ("Write a rough outline", 15, "medium"),
            ("Write the first draft", 45, "hard"),
            ("Check it and tidy up", 20, "medium"),
        ],
    ),
    (
        ("read", "module", "course", "study", "learn", "training"),
        [
            ("Skim the headings", 5, "easy"),
            ("Read one section at a time", 30, "medium"),
            ("Write 3 key points", 10, "easy"),
        ],
    ),
    (
        ("call", "phone", "book", "appointment", "schedule"),
        [
            ("Find the number or link", 5, "easy"),
            ("Write what you want to say", 5, "easy"),
            ("Make the call or booking", 10, "medium"),
            ("Add the date to your calendar", 5, "easy"),
        ],
    ),
    (
        ("fix", "bug", "code", "pull request", "review", "test"),
        [
            ("Open the problem and see it happen", 15, "medium"),
            ("Find the cause", 30, "hard"),
            ("Make the change", 30, "medium"),
            ("Test it and ask for a review", 15, "medium"),
        ],
    ),
]

DEFAULT_STEPS = [
    ("Get everything you need ready", 10, "easy"),
    ("Do the first small part", 20, "medium"),
    ("Do the rest", 30, "medium"),
    ("Check it over and finish", 10, "easy"),
]


def breakdown(title: str, existing: list[str]) -> list[dict]:
    lower = title.lower()
    steps = next((tpl for words, tpl in STEP_TEMPLATES if any(w in lower for w in words)), DEFAULT_STEPS)
    have = {s.strip().lower() for s in existing}
    return [{"title": t, "minutes": m, "difficulty": d} for t, m, d in steps if t.lower() not in have]


WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
LIST_HINTS = {
    "work": (
        "client",
        "email",
        "demo",
        "report",
        "meeting",
        "manager",
        "team",
        "standup",
        "pr ",
        "pull request",
        "expense",
        "slides",
        "docs",
        "api",
        "deploy",
        "staging",
        "it ",
        "monitor",
    ),
    "school": ("module", "course", "class", "assignment", "lecture", "professor", "exam", "study", "homework"),
    "health": ("doctor", "dentist", "gym", "walk", "water", "lunch", "sleep", "therapy", "pharmacy", "stretch"),
    "personal": ("groceries", "laundry", "rent", "birthday", "mom", "dad", "friend", "call home", "bank", "tidy"),
}
FILLER = re.compile(
    r"^(?:and\s+|also\s+|then\s+|oh\s+|ok\s+|so\s+)*(?:i\s+)?(?:really\s+)?"
    r"(?:need\s+to|have\s+to|has\s+to|must|should|gotta|got\s+to|want\s+to|remember\s+to|don'?t\s+forget\s+to|"
    r"to\s+do:?|todo:?)\s+",
    re.I,
)


def next_weekday(today: date, name: str) -> date:
    target = WEEKDAYS.index(name)
    ahead = (target - today.weekday()) % 7 or 7
    return today + timedelta(days=ahead)


def find_day(text: str, today: date) -> tuple[date | None, bool]:
    """Returns (day, is_deadline). "by Friday" is a deadline; "on Friday"/"Friday" is a day to do it."""
    lower = text.lower()
    deadline = bool(re.search(r"\b(by|before|due)\b", lower))
    if "today" in lower:
        return today, deadline
    if "tomorrow" in lower:
        return today + timedelta(days=1), deadline
    if "next week" in lower:
        return today + timedelta(days=7 - today.weekday()), deadline
    for name in WEEKDAYS:
        if re.search(rf"\b{name}\b", lower):
            return next_weekday(today, name), deadline
    return None, False


AT_TIME = re.compile(
    r"\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?![a-z])|\bat\s+(\d{1,2}):(\d{2})\b", re.I
)


def find_time(text: str) -> str | None:
    """A set time like "at 3pm", "10:30 am" or "at 15:00", as HH:MM."""
    m = AT_TIME.search(text)
    if not m:
        return None
    if m.group(4):
        hour, minute = int(m.group(4)), int(m.group(5))
    else:
        hour, minute = int(m.group(1)), int(m.group(2) or 0)
        if hour < 1 or hour > 12:
            return None
        pm = m.group(3).lower().startswith("p")
        hour = hour % 12 + (12 if pm else 0)
    if hour > 23 or minute > 59:
        return None
    return f"{hour:02d}:{minute:02d}"


def find_minutes(text: str) -> int | None:
    lower = text.lower()
    m = re.search(r"(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)\b", lower)
    if m:
        return int(float(m.group(1)) * 60)
    m = re.search(r"(\d+)\s*(m|min|mins|minute|minutes)\b", lower)
    if m:
        return int(m.group(1))
    if "quick" in lower:
        return 10
    return None


def guess_list(text: str) -> str | None:
    lower = f" {text.lower()} "
    for list_id, words in LIST_HINTS.items():
        if any(w in lower for w in words):
            return list_id
    return None


CONNECTORS = re.compile(r"^(?:(?:and|also|then|oh|ok|okay|so|plus|um|uh)\b[\s,]*)+", re.I)
SOMETIME = re.compile(r"\s+(?:sometime|some time|at some point|whenever|anytime|this week|soon)\s*$", re.I)


def clean_title(fragment: str) -> str:
    text = CONNECTORS.sub("", fragment.strip(" -•*\t.;,")).strip()
    text = FILLER.sub("", text).strip()
    text = SOMETIME.sub("", text).strip()
    text = re.sub(r"\s*\((?:\d+\s*(?:min|mins|minutes|h|hours?))\)\s*$", "", text, flags=re.I)
    text = re.sub(r"\s+", " ", AT_TIME.sub("", text)).strip()
    text = re.sub(
        r"\s+(?:by|before|on|due)\s+(?:today|tomorrow|next week|" + "|".join(WEEKDAYS) + r")\b.*$", "", text, flags=re.I
    )
    text = re.sub(r"\s+(?:today|tomorrow)$", "", text, flags=re.I)
    text = re.sub(r"\s+(?:on|at)$", "", text, flags=re.I)
    return (text[:1].upper() + text[1:]).strip() if text else ""


def split_dump(text: str) -> list[str]:
    parts = re.split(
        r"[\n;]+|(?<=[.!?])\s+|\s*(?:^|\s)[-•*]\s+|,\s*(?:and\s+)?(?=(?:i\s+)?(?:need|have|must|should|"
        r"remember|also|then|call|email|book|send|reply|finish|ask|write|read|buy|pay|check|fix|update|"
        r"prepare|submit|test|clean|tidy)\b)",
        text,
        flags=re.I,
    )
    return [p for p in (s.strip() for s in parts if s) if len(p) > 2]


def brain_dump(text: str, today: date) -> list[dict]:
    tasks = []
    seen: set[str] = set()
    for fragment in split_dump(text):
        title = clean_title(fragment)
        if len(title) < 3 or title.lower() in seen:
            continue
        seen.add(title.lower())
        day, is_deadline = find_day(fragment, today)
        planned = None if is_deadline or day is None else day.isoformat()
        tasks.append(
            {
                "title": title[:200],
                "list": guess_list(fragment),
                "minutes": find_minutes(fragment),
                "day": planned,
                "time": find_time(fragment) if planned else None,
                "deadline": f"{day.isoformat()}T{find_time(fragment) or '17:00'}" if is_deadline and day else None,
                "anytime": bool(re.search(r"\b(sometime|whenever|anytime|at some point)\b", fragment, re.I)),
                "note": None,
            }
        )
    return tasks[:25]


# ---------- meetings ----------
ACTION_PATTERNS = re.compile(
    r"\b(can you|could you|would you|please|you need to|you should|make sure|don't forget|remember to|"
    r"i'll|i will|we need to|we should|let's|action item|to do|follow up|send|share|finish|prepare|update)\b",
    re.I,
)
KEY_WORDS = re.compile(
    r"\b(goal|plan|decid|agree|deadline|release|launch|priority|important|next step|focus|because|so that|"
    r"feedback|budget|timeline|due)\w*",
    re.I,
)


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if len(s.strip()) > 8]


def summary(paragraphs: list[str], limit: int = 5) -> list[str]:
    picked: list[str] = []
    for para in paragraphs:
        for s in sentences(para):
            if KEY_WORDS.search(s) and s not in picked:
                picked.append(s)
    if not picked:
        picked = [s for p in paragraphs for s in sentences(p)][:limit]
    return picked[:limit]


def actions(paragraphs: list[str], today: date, student_name: str) -> list[dict]:
    found: list[dict] = []
    first = student_name.split()[0].lower() if student_name else ""
    for para in paragraphs:
        for s in sentences(para):
            if not ACTION_PATTERNS.search(s):
                continue
            lower = s.lower()
            owner = None
            name_call = re.match(r"^([A-Z][a-z]+),", s)
            if (first and re.search(rf"\b{re.escape(first)}\b", lower)) or re.search(
                r"\b(can|could|would) you\b|\byou need\b", lower
            ):
                owner = "you"
            elif name_call:
                owner = name_call.group(1)
            elif re.search(r"\bi('ll| will)\b", lower):
                owner = None
            day, _ = find_day(s, today)
            found.append({"text": s.rstrip(".")[:300], "owner": owner, "due": day.isoformat() if day else None})
    return found[:15]
