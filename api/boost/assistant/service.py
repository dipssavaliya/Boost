"""Boost's helper: AI (Gemini) when it's set up and the student has turned it on, built-in rules otherwise."""

import json
import re
from datetime import date
from difflib import SequenceMatcher

from ..config import get_settings
from ..errors import AppError
from . import pdf, rules
from .gemini import AssistantUnavailable, ask_json

VOICE = (
    "You work inside Boost, a calm planning app for autistic and neurodivergent interns. "
    "Write in plain, literal English: short sentences, no idioms, no exclamation marks, no emojis. "
    "Never shame, rush or judge. Always reply with JSON only, in exactly the shape asked for."
)


# Whole sentences, so each can be shown in French too. The screen adds a button to the AI settings.
_WHERE = "You can turn it on in Settings, under Privacy → AI and speech."
_FEATURES = ("Changing the list by chatting", "Write with Boost", "Reading a picture", "Reading a photo of notes")
HELPER_OFF = {feature: f"{feature} needs the AI helper. {_WHERE}" for feature in _FEATURES}


class NeedsHelper(AppError):
    def __init__(self, feature: str):
        super().__init__(409, "helper_off", HELPER_OFF[feature])


def ai_available() -> bool:
    return get_settings().ai_ready


def mode_for(profile: dict | None) -> str:
    """'ai' only when the service is set up and this student has agreed to use it."""
    return "ai" if ai_available() and bool((profile or {}).get("aiHelper")) else "rules"


def _minutes(value) -> int | None:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None
    return n if 1 <= n <= 480 else None


def _difficulty(value) -> str | None:
    return value if value in ("easy", "medium", "hard") else None


# ---------- Break it down ----------
def breakdown(title: str, notes: str | None, existing: list[str], mode: str) -> dict:
    if mode == "rules":
        return {"steps": rules.breakdown(title, existing), "note": None, "madeBy": "rules"}
    prompt = (
        f"Task: {title}\n"
        + (f"Notes: {notes}\n" if notes else "")
        + (f"Steps the student already has: {json.dumps(existing)}\n" if existing else "")
        + "Break the task into 3 to 7 small, concrete steps the student can start right away. Start each step "
        "with a verb. Give each step a realistic time in minutes (5 to 45) and how hard it may feel "
        '(easy, medium or hard). Do not repeat steps the student already has. Return: {"steps": [{"title": '
        'string, "minutes": number, "difficulty": "easy"|"medium"|"hard"}], "note": a short helpful tip or null}'
    )
    data = ask_json(VOICE, prompt)
    steps = [
        {
            "title": str(s.get("title", "")).strip()[:200],
            "minutes": _minutes(s.get("minutes")),
            "difficulty": _difficulty(s.get("difficulty")),
        }
        for s in data.get("steps", [])
        if str(s.get("title", "")).strip()
    ][:10]
    note = data.get("note")
    return {"steps": steps, "note": str(note)[:300] if note else None, "madeBy": "ai"}


# ---------- Brain dump ----------
def _similar(a: str, b: str) -> bool:
    return SequenceMatcher(None, a.lower(), b.lower()).ratio() >= 0.82


def _mark_duplicates(tasks: list[dict], existing: list[dict]) -> list[dict]:
    for t in tasks:
        match = next((e for e in existing if _similar(t["title"], e["title"])), None)
        t["duplicateOf"] = {"id": match["id"], "title": match["title"]} if match else None
    return tasks


def _clock(value) -> str | None:
    """A time of day as HH:MM, or None when it isn't one."""
    if not isinstance(value, str):
        return None
    m = re.fullmatch(r"\s*(\d{1,2}):(\d{2})\s*", value)
    if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
        return None
    return f"{int(m.group(1)):02d}:{m.group(2)}"


def _clean_dump_tasks(raw: list, lists: dict[str, str]) -> list[dict]:
    out = []
    for t in raw[:25]:
        title = str(t.get("title", "")).strip()
        if not title:
            continue
        list_id = t.get("list")
        day = t.get("day") if isinstance(t.get("day"), str) and len(t["day"]) == 10 else None
        out.append(
            {
                "title": title[:200],
                "list": list_id if list_id in lists else None,
                "minutes": _minutes(t.get("minutes")),
                "day": day,
                "deadline": t.get("deadline") if isinstance(t.get("deadline"), str) else None,
                "time": _clock(t.get("time")) if day else None,
                "anytime": bool(t.get("anytime")),
                "note": str(t["note"])[:200] if t.get("note") else None,
            }
        )
    return out


def brain_dump(text: str, today: date, lists: dict[str, str], existing: list[dict], mode: str) -> dict:
    if mode == "rules":
        tasks = rules.brain_dump(text, today)
        for t in tasks:
            if t["list"] not in lists:
                t["list"] = None
        return {"tasks": _mark_duplicates(tasks, existing), "madeBy": "rules"}
    prompt = (
        f"Today is {today.isoformat()} ({today.strftime('%A')}).\n"
        f"The student's lists (id: name): {json.dumps(lists)}\n"
        f'Brain dump:\n"""\n{text}\n"""\n'
        "Turn this into separate, clear tasks. One action per task. Start each title with a verb. Keep the "
        "student's own words where you can. Split a task into two only if it is really two jobs, and say so in "
        "the note. Pick the best list id or null. Estimate minutes if you can. If a day to do it is mentioned, set "
        '"day" (YYYY-MM-DD); if it says "by" or "before" a time, set "deadline" (YYYY-MM-DDTHH:MM) instead. '
        'If it happens at a set time (an appointment at 3 pm), also set "time" (HH:MM, 24-hour) and the day. '
        'Set "anytime" true for things with no time pressure. Return: {"tasks": [{"title": string, "list": '
        'string|null, "minutes": number|null, "day": string|null, "time": string|null, "deadline": string|null, '
        '"anytime": boolean, "note": string|null}]}'
    )
    data = ask_json(VOICE, prompt)
    return {"tasks": _mark_duplicates(_clean_dump_tasks(data.get("tasks", []), lists), existing), "madeBy": "ai"}


def revise_dump(
    tasks: list[dict], instruction: str, today: date, lists: dict[str, str], existing: list[dict], mode: str
) -> dict:
    if mode == "rules":
        raise NeedsHelper("Changing the list by chatting")
    prompt = (
        f"Today is {today.isoformat()}. Lists (id: name): {json.dumps(lists)}\n"
        f"Current suggested tasks: {json.dumps(tasks)}\n"
        f"The student asks: {instruction}\n"
        "Change the tasks as asked and nothing else. Return the full new list and a one-sentence reply that says "
        'exactly what you changed. Return: {"tasks": [same shape as above], "reply": string}'
    )
    data = ask_json(VOICE, prompt)
    return {
        "tasks": _mark_duplicates(_clean_dump_tasks(data.get("tasks", []), lists), existing),
        "reply": str(data.get("reply") or "Done.")[:300],
        "madeBy": "ai",
    }


# ---------- Meeting notes and Tone Radar ----------
TONES = ("directive", "constructive", "joking", "supportive", "information")


def meeting_notes(
    paragraphs: list[dict], student_name: str, today: date, want_tone: bool, mode: str, about: str | None = None
) -> dict:
    texts = [p["text"] for p in paragraphs]
    if mode == "rules":
        return {
            "summary": rules.summary(texts),
            "actions": rules.actions(texts, today, student_name),
            "tone": {},
            "madeBy": "rules",
        }
    numbered = "\n".join(
        f"[{i}]{' ' + p['speaker'] + ':' if p.get('speaker') else ''} {p['text']}" for i, p in enumerate(paragraphs)
    )
    tone_part = (
        'Also label the tone of each paragraph, as a careful guess: "directive" (a clear request or instruction), '
        '"constructive" (feedback on how to improve), "joking", "supportive" (offering help or praise), or '
        '"information" (just facts). Say "sure": true only if the tone is clear from the words. Give "why" in one '
        'short sentence that points to the words. Add "tone": [{"p": paragraph number, "label": string, "sure": '
        'boolean, "why": string}].'
        if want_tone
        else 'Return "tone": [].'
    )
    prompt = (
        f'Today is {today.isoformat()}. The student is {student_name or "the user"}; call them "you".\n'
        + (f"What the meeting is about, in the student's words: {about}\n" if about else "")
        + f"Meeting transcript, by paragraph:\n{numbered}\n\n"
        "Write a short summary as up to 6 plain bullet points. List action items: things someone agreed or was "
        'asked to do. For each, say who it is for ("you", a name, or null) and a due date (YYYY-MM-DD) if one was '
        "said. Only include what was actually said; do not invent anything. "
        + tone_part
        + ' Return: {"summary": [string], "actions": [{"text": string, "owner": string|null, "due": string|null}], '
        '"tone": [...]}'
    )
    data = ask_json(VOICE, prompt, timeout=120)
    tone = {}
    for item in data.get("tone", []) if want_tone else []:
        try:
            index = int(item.get("p"))
        except (TypeError, ValueError):
            continue
        if 0 <= index < len(paragraphs) and item.get("label") in TONES:
            tone[index] = {
                "label": item["label"],
                "sure": bool(item.get("sure")),
                "why": str(item.get("why", ""))[:240],
            }
    actions = [
        {
            "text": str(a.get("text", "")).strip()[:300],
            "owner": a.get("owner") or None,
            "due": a.get("due") if isinstance(a.get("due"), str) and len(a["due"]) == 10 else None,
        }
        for a in data.get("actions", [])
        if str(a.get("text", "")).strip()
    ][:20]
    return {
        "summary": [str(s)[:400] for s in data.get("summary", [])][:8],
        "actions": actions,
        "tone": tone,
        "madeBy": "ai",
    }


# ---------- Write with Boost ----------
# Messages are written as the student, to people at work, so they get a voice of their own: natural and
# human. Only the notes to the student ("reply") keep Boost's plain, literal voice.
WRITER = (
    "You help an intern write messages to the people they work with. Everything in the message must read as if "
    "the intern wrote it themselves: natural, specific and human, like a thoughtful colleague, never like a "
    "template or a chatbot. Use contractions (I'm, I'd, it's), everyday words, and a mix of short and longer "
    'sentences. Match the tone asked for. Leave out stock phrases such as "I hope this email finds you well", '
    '"I am writing to", "I want to ask for", "I wanted to reach out", "Thank you for reading this", '
    '"Thank you for your understanding", "Please do not hesitate to", "Kindly", "Furthermore" and "Additionally". '
    'The "reply" field is for the intern, not the reader: write it in plain, literal English, in short sentences, '
    "with no idioms, kind and calm. Never shame, rush or judge. Always reply with JSON only, in exactly the shape "
    "asked for."
)
TONE_WORDS = {
    "direct": "polite and direct: clear and to the point, still friendly, with no padding",
    "warm": (
        "warm and friendly: a kind opening line, a little context or thanks, the request asked gently "
        '("Would it be possible...", "I was wondering if..."), and a friendly close'
    ),
    "friendly": "friendly and relaxed, like a quick note to a colleague you get on with",
    "neutral": "neutral and matter-of-fact",
    "formal": "formal and professional: courteous, full sentences, no slang",
    "softer": "softer and gentle: tentative wording that leaves the reader room to say no",
}
LENGTH_WORDS = {
    "short": "short (2 to 4 sentences)",
    "medium": "medium (one or two short paragraphs)",
    "detailed": "detailed but clear",
}
TWEAKS = {
    "shorter": "Make it shorter. Keep the request and the key facts.",
    "even-shorter": "Make it even shorter: the fewest words that still keep the meaning.",
    "formal": "Make it more formal.",
    "clearer": "Make it clearer: put the main point first and use simpler words.",
    "softer": "Make it softer and kinder, without losing the request.",
    "direct": "Make it more direct, still polite.",
    "warmer": "Make it warmer and friendlier: a kind opening, gentler wording for the request, a friendly close.",
    "bullets": "Put the main points in a short bulleted list (lines starting with '- ').",
    "again": "Write a different version. Don't reuse the same sentences.",
}
SOUND_WORDS = {
    "formal": "more formal",
    "softer": "softer",
    "direct": "more direct",
    "shorter": "shorter",
    "clearer": "clearer",
}
ANSWER_WORDS = {
    "yes": "Yes.",
    "yes-but": "Yes, with a condition or a change.",
    "no": "No, kindly.",
    "more-time": "I need more time before I can answer.",
    "question": "I have a question first.",
}
WORRY_WORDS = {
    "hard-questions": "hard questions",
    "going-blank": "going blank",
    "too-much": "saying too much",
    "interrupted": "being interrupted",
}
KIND_WORDS = {
    "draft": "write a new message",
    "rewrite": "rewrite the student's own text so it is clear and kind, keeping their meaning",
    "reply": "write a reply to a message the student got",
    "ask": "write a message that asks for something (time, help, a change)",
    "prepare": "help the student get ready to say something in person",
}
CHANNEL_WORDS = {"email": "email", "chat": "a Teams or Slack message", "text": "a text message"}
SURE = ("sure", "fairly sure", "not sure")
ASK_KINDS = ("request", "question", "information", "invitation", "feedback", "complaint")


def _strings(value, limit: int = 6, size: int = 300) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(v).strip()[:size] for v in value if str(v).strip()][:limit]


def _text(value, size: int) -> str:
    return str(value or "").strip()[:size]


def _clock(value) -> str | None:
    """'17:00' from what the model gave, or None."""
    text = _text(value, 5)
    looks_right = len(text) == 5 and text[2] == ":" and text[:2].isdigit() and text[3:].isdigit()
    return text if looks_right and int(text[:2]) < 24 and int(text[3:]) < 60 else None


def _write_lines(data: dict, student_name: str) -> list[str]:
    kind = data["mode"]
    tone = data.get("tone_words") or TONE_WORDS.get(data.get("tone") or "direct", "polite and direct")
    length = data.get("length_words") or LENGTH_WORDS.get(data.get("length") or "short", "short")
    lines = [
        f"Job: {KIND_WORDS.get(kind, KIND_WORDS['draft'])}.",
        f"The student's first name: {(student_name or '').split(' ')[0] or 'not given'}.",
        f"Who it is for: {data.get('audience') or 'a coworker'}.",
    ]
    if kind != "prepare":
        lines.append(f"Where it will be sent: {CHANNEL_WORDS.get(data.get('channel') or 'email', 'email')}.")
    if data.get("goal"):
        label = {"prepare": "What the conversation is about", "draft": "What the student wants to write"}.get(
            kind, "What the student wants to happen"
        )
        lines.append(f"{label}: {data['goal']}")
    if kind == "rewrite":
        sounds = [SOUND_WORDS[x] for x in data.get("sounds") or [] if x in SOUND_WORDS]
        if data.get("tone_words"):
            sounds.append(data["tone_words"])
        lines.append(f"How it should sound: {', '.join(sounds) or 'clear and kind'}.")
        lines.append(
            "Keep the student's own words wherever you can."
            if data.get("keep_words")
            else "You may change the wording freely."
        )
    elif kind == "prepare":
        if data.get("when"):
            lines.append(f"When the conversation is: {data['when']}")
        worries = [WORRY_WORDS.get(x, x) for x in data.get("worries") or []]
        if worries:
            lines.append(f"What worries the student: {', '.join(worries)}. Help with these.")
    else:
        lines += [f"Tone: {tone}.", f"Length: {length}."]
    if kind == "reply":
        answer = data.get("answer_words") or ANSWER_WORDS.get(data.get("answer") or "", "")
        if answer:
            lines.append(f"What the student wants to say back: {answer}")
    if kind == "draft" and data.get("points"):
        lines.append(
            "The student's points, in this order (keep the order, one point each):\n"
            + "\n".join(f"- {p}" for p in data["points"])
        )
    if data.get("text"):
        label = {"rewrite": "The student's text", "reply": "The message they got"}.get(kind, "Notes from the student")
        lines.append(f'{label}:\n"""\n{data["text"]}\n"""')
    if data.get("context"):
        lines.append(
            "Background from photos and PDFs the student added. Use it for facts, names and dates. Don't copy it "
            f'out or mention the files:\n"""\n{data["context"]}\n"""'
        )
    if data.get("previous"):
        lines.append(f'Your last version (change this one):\n"""\n{data["previous"]}\n"""')
    if data.get("tweak") in TWEAKS:
        lines.append(f"Change to make: {TWEAKS[data['tweak']]}")
    if data.get("instruction"):
        lines.append(f"The student also says: {data['instruction']}")
    return lines


COMMON = (
    "Write in the student's voice, ready to send. After a natural greeting, make the main point easy to find in "
    "the first two or three sentences. Don't over-apologise. Greet the reader by name when the student gave one "
    '("Hi Sam,"); otherwise use a plain greeting ("Hi,") rather than a placeholder. Sign off with the student\'s '
    "first name when it fits the channel (usually for email, not for chat or text). Never invent facts, dates or "
    "names the student did not give. If a detail is missing, write around it naturally. Use a [bracket] only when "
    "the message can't work without that detail, and never for a name, a team or the company. "
)
TASKS = {
    "draft": (
        COMMON + "First list the student's points in a sensible order, one short line each (keep their own points "
        "if they gave them). Then write the message from those points. For email, include a short clear subject; "
        'otherwise subject is null. List, in 2 to 4 short items, what you did. Also give "reply": one or two kind '
        "sentences to the student about the draft.",
        '{"reply": string, "points": [string], "subject": string|null, "draft": string, "whatBoostDid": [string]}',
    ),
    "rewrite": (
        "Rewrite the student's text the way they asked, keeping their meaning. Fix spelling, capitals and "
        "punctuation. List the changes in 2 to 5 short items. Also list the changes word by word: pairs of the "
        'words they wrote and the words you used (use "(nothing)" when you added something new). Also give '
        '"reply": one kind sentence to the student.',
        '{"reply": string, "draft": string, "changes": [string], "words": [{"was": string, "now": string}]}',
    ),
    "ask": (
        COMMON + "Write a message that asks for what the student wants. For email, include a short clear subject; "
        "otherwise subject is null. List, in 2 to 4 short items, what you did. Say in one or two sentences how the "
        "reader might take this message, and how sure you are (sure, fairly sure or not sure). Give 3 short tips "
        "for saying it in person instead (an opening line, a likely question with an answer, and a way to ask "
        'for time to think). Also give "reply": one or two kind sentences to the student (for example why '
        "asking early is normal).",
        '{"reply": string, "subject": string|null, "draft": string, "whatBoostDid": [string], "howItMayRead": string, '
        '"sure": "sure"|"fairly sure"|"not sure", "inPerson": [string]}',
    ),
    "reply": (
        COMMON + "First say plainly what the message is asking: the request in a few words, when they need an "
        'answer (in words, and as a 24-hour time today like "17:00" if there is one, otherwise null), what kind of '
        "message it is (request, question, information, invitation, feedback or complaint), how sure you are, and "
        'one short calm note (for example "It is a question with a deadline, not a complaint."). Then write the '
        "reply with the student's answer in the first line. List, in 2 to 4 short items, what you did. Also give "
        '"reply": one kind sentence to the student.',
        '{"reply": string, "asking": {"request": string, "when": string|null, "by": string|null, "kind": string, '
        '"sure": "sure"|"fairly sure"|"not sure", "note": string}, "draft": string, "whatBoostDid": [string]}',
    ),
    "prepare": (
        "Help the student prepare to say this in person. Write every line the way people really talk, with "
        "contractions. Give an opening sentence, 2 to 4 short points to make, "
        "2 or 3 questions the other person might ask with a calm answer for each, one or two sentences to use if "
        "they need time to think, and the first thing the other person might say when the student starts (for a "
        'practice run). Also give "reply": one or two kind sentences to the student about the plan.',
        '{"reply": string, "opening": string, "points": [string], "questions": [{"q": string, "a": string}], '
        '"pause": [string], "firstLine": string, "whatBoostDid": [string]}',
    ),
}


def write(data: dict, student_name: str, mode: str) -> dict:
    if mode == "rules":
        raise NeedsHelper("Write with Boost")
    kind = data["mode"] if data.get("mode") in TASKS else "draft"
    task, shape = TASKS[kind]
    prompt = "\n".join(_write_lines({**data, "mode": kind}, student_name)) + f"\n\n{task}\nReturn: {shape}"
    raw = ask_json(WRITER, prompt, temperature=0.6)
    if not isinstance(raw, dict):
        raw = {}
    result: dict = {
        "mode": kind,
        "reply": _text(raw.get("reply"), 600) or None,
        "whatBoostDid": _strings(raw.get("whatBoostDid")),
        "madeBy": "ai",
    }
    channel = data.get("channel") or "email"

    if kind == "prepare":
        questions = raw.get("questions") if isinstance(raw.get("questions"), list) else []
        pause = raw.get("pause")
        result.update(
            {
                "opening": _text(raw.get("opening"), 400),
                "points": _strings(raw.get("points")),
                "questions": [
                    {"q": _text(q.get("q"), 300), "a": _text(q.get("a"), 400)}
                    for q in questions
                    if isinstance(q, dict) and _text(q.get("q"), 300)
                ][:4],
                "pause": _strings(pause, 3) if isinstance(pause, list) else _strings([pause], 1),
                "firstLine": _text(raw.get("firstLine"), 200) or None,
            }
        )
        if not result["opening"] and not result["points"]:
            raise AssistantUnavailable("The AI helper gave an empty plan. Please try again.")
        return result

    draft = _text(raw.get("draft"), 6000)
    if not draft:
        raise AssistantUnavailable("The AI helper gave an empty draft. Please try again.")
    result["draft"] = draft
    subject = raw.get("subject")
    result["subject"] = _text(subject, 150) if subject and channel == "email" and kind in ("draft", "ask") else None
    if kind == "draft":
        result["points"] = _strings(raw.get("points"), 8, 200)
    elif kind == "rewrite":
        words = raw.get("words") if isinstance(raw.get("words"), list) else []
        result["changes"] = _strings(raw.get("changes"))
        result["words"] = [
            {"was": _text(w.get("was"), 200) or "(nothing)", "now": _text(w.get("now"), 300)}
            for w in words
            if isinstance(w, dict) and _text(w.get("now"), 300)
        ][:12]
    elif kind == "ask":
        result["howItMayRead"] = _text(raw.get("howItMayRead"), 400) or None
        result["sure"] = raw.get("sure") if raw.get("sure") in SURE else "fairly sure"
        result["inPerson"] = _strings(raw.get("inPerson"), 4)
    elif kind == "reply":
        asking = raw.get("asking") if isinstance(raw.get("asking"), dict) else {}
        result["asking"] = {
            "request": _text(asking.get("request"), 300),
            "when": _text(asking.get("when"), 120) or None,
            "by": _clock(asking.get("by")),
            "kind": asking.get("kind") if asking.get("kind") in ASK_KINDS else "request",
            "sure": asking.get("sure") if asking.get("sure") in SURE else "fairly sure",
            "note": _text(asking.get("note"), 200) or None,
        }
    return result


# ---------- Read a photo of notes ----------
def read_photo(image: bytes, mime: str, mode: str, kind: str = "notes") -> dict:
    """The words in a photo of notes, or in a screenshot of a message. The picture itself is never stored."""
    if mode != "ai":
        raise NeedsHelper("Reading a picture" if kind == "message" else "Reading a photo of notes")
    if kind == "message":
        prompt = (
            "This is a screenshot of a message someone got (an email, a Teams or Slack chat, or a text). Copy out "
            "the message itself exactly as written, keeping its line breaks. Leave out buttons, menus, times and "
            "other parts of the app. If there are several messages, copy the latest one sent to the reader. Also "
            "give the app it came from if you can tell (for example Teams, Slack, Outlook, Gmail), and who sent it. "
            'Return: {"lines": [string], "app": string|null, "from": string|null}. If there is no message, '
            'return {"lines": []}.'
        )
    else:
        prompt = (
            "This is a photo of someone's notes, often handwritten. Copy out the words exactly as written, one "
            "line per line in the notes. Do not add, explain or fix anything, apart from obvious spelling. Skip "
            'doodles and crossed-out words. Return: {"lines": [string]}. If there are no readable words, return '
            '{"lines": []}.'
        )
    data = ask_json(VOICE, prompt, temperature=0.1, images=[(mime, image)])
    data = data if isinstance(data, dict) else {}
    raw = [str(x) for x in (data.get("lines") or []) if str(x).strip()]
    lines = [x.strip() for x in raw] if kind == "message" else [" ".join(x.split()) for x in raw]
    out = {"text": "\n".join(lines[:80]), "lines": len(lines)}
    if kind == "message":
        out["app"] = _text(data.get("app"), 40) or None
        out["from"] = _text(data.get("from"), 80) or None
    return out


# ---------- Several photos and PDFs of notes, for one brain dump ----------
PDF_PAGES = 10
FILE_LINES = 400
FILE_CHARS = 8000
# Gemini takes up to 20 MB in one request. Files travel base64-encoded, which adds a third, so one
# request carries at most this much. Bigger sets are split into as few requests as fit.
SEND_BYTES = 14 * 1024 * 1024

# Whole sentences, so each can be shown in French too.
PAGE_PROBLEMS = {
    "bad_type": "Please use photos (JPG, PNG, WebP or HEIC) or PDFs.",
    "too_big": "This file is too large. Please use one under 10 MB.",
    "too_long": "This PDF has more than 10 pages. Please upload only the pages you need.",
    "locked": "This PDF is protected with a password. Please save a copy without one.",
    "unreadable": "Boost couldn't open this file. Please save it again and try once more.",
    "helper_off": "Reading photos and scanned PDFs needs the AI helper.",
    "partly": "Some pages of this PDF are scans. Reading them needs the AI helper.",
}


def _fill(result: dict, lines, read_by: str) -> None:
    clean = [" ".join(str(x).split()) for x in lines or []]
    clean = [x for x in clean if x][:FILE_LINES]
    result.update(text="\n".join(clean)[:FILE_CHARS], lines=len(clean), read_by=read_by)


def _batches(indexes: list[int], files: list[dict]) -> list[list[int]]:
    """Files in their order, grouped so that no request is too big for the AI service."""
    out: list[list[int]] = []
    size = 0
    for i in indexes:
        if not out or size + len(files[i]["data"]) > SEND_BYTES:
            out.append([])
            size = 0
        out[-1].append(i)
        size += len(files[i]["data"])
    return out


def _read_with_ai(batch: list[int], files: list[dict], results: list[dict]) -> None:
    listing = "; ".join(
        f"file {n}: " + (f"a PDF with {results[i]['pages']} pages" if files[i]["kind"] == "pdf" else "a photo")
        for n, i in enumerate(batch, 1)
    )
    prompt = (
        f"These are {len(batch)} files of someone's notes, in this order ({listing}). The notes are often "
        "handwritten. For each file, copy out the words exactly as written, one line per line in the notes, "
        "page after page. Do not add, explain or fix anything, apart from obvious spelling. Skip doodles and "
        'crossed-out words. Return: {"files": [{"lines": [string]}]}, with one entry per file, in the same '
        'order. A file with no readable words gets {"lines": []}.'
    )
    try:
        data = ask_json(
            VOICE, prompt, temperature=0.1, timeout=120.0, images=[(files[i]["mime"], files[i]["data"]) for i in batch]
        )
    except AssistantUnavailable as exc:
        for i in batch:
            results[i].update(code=exc.code, problem=exc.message)
        return
    entries = data.get("files") if isinstance(data, dict) else None
    if isinstance(entries, list) and len(entries) == len(batch):
        for i, entry in zip(batch, entries, strict=True):
            _fill(results[i], entry.get("lines") if isinstance(entry, dict) else entry, "ai")
    elif len(batch) == 1:
        _fill(results[batch[0]], data.get("lines") if isinstance(data, dict) else [], "ai")
    else:
        # The answer didn't line up with the files, so each is read on its own instead.
        for i in batch:
            _read_with_ai([i], files, results)


def read_pages(files: list[dict], mode: str) -> list[dict]:
    """The words in up to 5 photos and PDFs of notes, in order, for the student to check.

    Each file is {"name", "kind": "photo" | "pdf", "mime", "data"}, plus "code" when it was turned away on
    arrival. Typed PDFs are read here and need no AI. Photos and scanned PDFs go to the AI helper together,
    usually in one request. Nothing is stored.
    """
    results = [
        {"name": f["name"], "kind": f["kind"], "pages": 1, "text": "", "lines": 0, "read_by": None} for f in files
    ]

    def turn_away(i: int, code: str) -> None:
        results[i].update(code=code, problem=PAGE_PROBLEMS[code])

    for_ai: list[int] = []
    for i, f in enumerate(files):
        if f.get("code"):
            turn_away(i, f["code"])
            continue
        if not f["data"]:
            turn_away(i, "unreadable")
            continue
        if f["kind"] == "pdf":
            try:
                pages, texts = pdf.read_pdf(f["data"], PDF_PAGES)
            except pdf.PdfProblem as problem:
                results[i]["pages"] = problem.pages
                turn_away(i, problem.code)
                continue
            results[i]["pages"] = pages
            if all(pdf.typed(x) for x in texts):
                _fill(results[i], [line for x in texts for line in x.splitlines()], "pdf")
                continue
            if mode != "ai":
                typed_lines = [line for x in texts if pdf.typed(x) for line in x.splitlines()]
                if typed_lines:
                    _fill(results[i], typed_lines, "pdf")
                turn_away(i, "partly" if typed_lines else "helper_off")
                continue
        elif mode != "ai":
            turn_away(i, "helper_off")
            continue
        for_ai.append(i)

    for batch in _batches(for_ai, files):
        _read_with_ai(batch, files, results)
    return results
