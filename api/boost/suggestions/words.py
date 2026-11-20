"""The few sentences Boost writes itself for task ideas, in the student's language."""

from datetime import date

MONTHS = {
    "en": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    "fr": ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."],
}

# (words in the event title, idea, minutes, how it may feel, reason)
RULES = [
    (
        ("review", "evaluation", "appraisal", "évaluation", "bilan"),
        {"en": "Write 3 questions for your {name} ({date})", "fr": "Écrire 3 questions pour votre {name} ({date})"},
        20,
        "easy",
        {"en": "because the review is on your calendar", "fr": "parce que le bilan est dans votre calendrier"},
    ),
    (
        ("1:1", "1-1", "one-on-one", "one on one", "check-in", "tête-à-tête"),
        {"en": "Note 2 things to bring to your {name} ({date})", "fr": "Noter 2 sujets pour votre {name} ({date})"},
        10,
        "easy",
        {"en": "because it is on your calendar", "fr": "parce que c'est dans votre calendrier"},
    ),
    (
        ("presentation", "demo", "pitch", "showcase", "présentation", "démo"),
        {"en": "Practise the {name} out loud once ({date})", "fr": "Répéter la {name} à voix haute une fois ({date})"},
        30,
        "medium",
        {"en": "because it is on your calendar", "fr": "parce que c'est dans votre calendrier"},
    ),
    (
        ("interview", "entretien"),
        {
            "en": "Read the role description again before your {name} ({date})",
            "fr": "Relire la description du poste avant votre {name} ({date})",
        },
        15,
        "easy",
        {"en": "because it is on your calendar", "fr": "parce que c'est dans votre calendrier"},
    ),
]


def short_date(day: date, language: str) -> str:
    months = MONTHS.get(language, MONTHS["en"])
    if language == "fr":
        return f"{day.day} {months[day.month - 1]}"
    return f"{months[day.month - 1]} {day.day}"


def soften(title: str) -> str:
    """'Mid-internship review' reads better as 'mid-internship review' inside a sentence."""
    if len(title) > 1 and title[0].isupper() and title[1].islower():
        return title[0].lower() + title[1:]
    return title


def idea_for(title: str, day: date, language: str) -> tuple[str, int, str, str] | None:
    lowered = title.lower()
    lang = language if language in ("en", "fr") else "en"
    for words, idea, minutes, feel, reason in RULES:
        if any(w in lowered for w in words):
            text = idea[lang].format(name=soften(title), date=short_date(day, lang))
            return text, minutes, feel, reason[lang]
    return None
