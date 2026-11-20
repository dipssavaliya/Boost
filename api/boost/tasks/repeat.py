"""Repeating tasks: when one is finished, the next one is created for its next day."""

from datetime import date, timedelta

from .models import Repeat

WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def next_day(rule: Repeat, after: date) -> date | None:
    if rule.rule == "none":
        return None
    if rule.rule == "daily":
        return after + timedelta(days=1)
    if rule.rule == "weekdays":
        d = after + timedelta(days=1)
        while d.weekday() >= 5:
            d += timedelta(days=1)
        return d
    if rule.rule == "weekly":
        days = rule.weekdays or [after.weekday()]
        for i in range(1, 8):
            d = after + timedelta(days=i)
            if d.weekday() in days:
                return d
        return after + timedelta(days=7)
    if rule.rule == "monthly":
        month = after.month % 12 + 1
        year = after.year + (1 if month == 1 else 0)
        for day in (after.day, 30, 29, 28):
            try:
                return date(year, month, day)
            except ValueError:
                continue
    return None


def describe(rule: Repeat) -> str:
    if rule.rule == "daily":
        return "Every day"
    if rule.rule == "weekdays":
        return "Every weekday"
    if rule.rule == "weekly":
        if not rule.weekdays:
            return "Every week"
        return "Every " + ", ".join(WEEKDAY_NAMES[d] for d in rule.weekdays)
    if rule.rule == "monthly":
        return "Every month"
    return "Does not repeat"
