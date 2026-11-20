"""Sentences the server writes (notices and emails), in English or French.

A notice is saved with its sentence pattern and values, so the website shows it in the reader's
language (web/src/lib/notices.ts). Emails are written here, so the French for every pattern that can
go out by email is kept below.

Values with these names are formatted for the language rather than shown as they are:
    time   a minute of the day (570 = 9:30 am)
    date   a day, YYYY-MM-DD
    at     a moment, ISO 8601 (shown in the time zone given to fill())
"""

from datetime import date, datetime

from .clock import parse_iso, zone

FRENCH = {
    "{name} is due today at {time}": "{name} est à rendre aujourd'hui à {time}",
    "{name} is due tomorrow": "{name} est à rendre demain",
    "{name} is due {date}": "{name} est à rendre le {date}",
    "Time to start: {name}": "C'est le moment de commencer : {name}",
    "{name} starts at {time}": "{name} commence à {time}",
    "Reminder you set: at the time itself": "Rappel que tu as choisi : au moment même",
    "Reminder you set: {n} minutes before": "Rappel que tu as choisi : {n} minutes avant",
    "Reminder you set: 1 hour before": "Rappel que tu as choisi : 1 heure avant",
    "Reminder you set: {n} hours before": "Rappel que tu as choisi : {n} heures avant",
    "Reminder you set: 1 day before": "Rappel que tu as choisi : 1 jour avant",
    "Reminder you set: {n} days before": "Rappel que tu as choisi : {n} jours avant",
    "Reminder you set: 1 week before": "Rappel que tu as choisi : 1 semaine avant",
    "Reminder you set: {n} weeks before": "Rappel que tu as choisi : {n} semaines avant",
    "{name} shared a weekly update": "{name} a partagé un point de la semaine",
    "Week of {date}": "Semaine du {date}",
    "Open it in Boost: {link}": "Ouvrir dans Boost : {link}",
    "{name} asked you to be their mentor in Boost": "{name} t'a demandé d'être son mentor dans Boost",
    "{name} uses Boost, the Sapphire app for interns, and would like you to be their mentor. "
    "You only see what they choose to send you: weekly updates, and whether they took on a task you suggested.": (
        "{name} utilise Boost, l'application de Sapphire pour les stagiaires, et aimerait que tu sois son mentor. "
        "Tu vois seulement ce que cette personne choisit de t'envoyer : les points de la semaine, et si elle a "
        "accepté une tâche que tu as suggérée."
    ),
    "To accept, sign in to Boost with this email address ({email}), or create an account with it.": (
        "Pour accepter, connecte-toi à Boost avec cette adresse courriel ({email}), ou crée un compte avec elle."
    ),
    'You get these emails because you turned on "Also send by email" in Boost. You can turn it off in Settings.': (
        "Tu reçois ces courriels parce que tu as activé « Envoyer aussi par courriel » dans Boost. "
        "Tu peux le désactiver dans les Paramètres."
    ),
}

_DAYS_EN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
_MONTHS_EN = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]  # fmt: skip
_DAYS_FR = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
_MONTHS_FR = [
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
]  # fmt: skip


def _clock(minute: int, language: str) -> str:
    hour, minute = (minute // 60) % 24, minute % 60
    if language == "fr":
        return f"{hour} h {minute:02d}"
    return f"{hour % 12 or 12}:{minute:02d} {'AM' if hour < 12 else 'PM'}"


def _day(day: date, language: str) -> str:
    if language == "fr":
        return f"{_DAYS_FR[day.weekday()]} {day.day} {_MONTHS_FR[day.month - 1]}"
    return f"{_DAYS_EN[day.weekday()]}, {_MONTHS_EN[day.month - 1]} {day.day}"


def _moment(value: str, language: str, time_zone: str | None) -> str:
    local: datetime = parse_iso(value).astimezone(zone(time_zone))
    clock = _clock(local.hour * 60 + local.minute, language)
    return f"{_day(local.date(), language)} {'à' if language == 'fr' else 'at'} {clock}"


def language_of(profile: dict | None) -> str:
    """The language someone chose in Settings (saved with their profile)."""
    chosen = ((profile or {}).get("preferences") or {}).get("language")
    return chosen if chosen in ("en", "fr") else "en"


def word(text: str, language: str = "en") -> str:
    """One fixed sentence or label in the language."""
    return FRENCH.get(text, text) if language == "fr" else text


def fill(
    template: str,
    values: dict | None = None,
    language: str = "en",
    time_zone: str | None = None,
    translate: tuple[str, ...] | list[str] = (),
) -> str:
    """The sentence in the language, with its values put in. Values named in `translate` are
    fixed words (like "No rush") that are translated too."""
    shown = {}
    for key, value in (values or {}).items():
        if key == "time" and isinstance(value, int):
            value = _clock(value, language)
        elif key == "date" and isinstance(value, str):
            value = _day(date.fromisoformat(value[:10]), language)
        elif key == "at" and isinstance(value, str):
            value = _moment(value, language, time_zone)
        elif key in translate and isinstance(value, str):
            value = word(value, language)
        shown[key] = value
    return word(template, language).format(**shown)
