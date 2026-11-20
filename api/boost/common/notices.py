"""In-app notices ("Notes ready: Q4 planning"). Shown on Today and under Notifications."""

from pydantic import Field

from ..store import Store
from .clock import iso
from .language import fill
from .model import ApiModel


class NoticeText(ApiModel):
    """The sentence patterns behind a notice, so it can be shown in the reader's language."""

    title: str
    detail: str | None = None
    values: dict[str, str | int | float | None] = Field(default_factory=dict)
    translate: list[str] = Field(default_factory=list)


def add_notice(
    store: Store,
    uid: str,
    kind: str,
    title: str,
    link: str | None = None,
    detail: str | None = None,
    key: str | None = None,
    link_label: str | None = None,
    values: dict | None = None,
    translate: tuple[str, ...] = (),
    note: str | None = None,
    time_zone: str | None = None,
) -> None:
    """Adds a notice. With a key, the same notice is only ever added once.

    With `values`, `title` and `detail` are sentence patterns like "Notes ready: {title}". The
    patterns are kept with the notice so the website can show it in the reader's language.
    `note` is someone's own words (a reply, a reason) and is shown exactly as written.
    """
    notice_id = key or store.new_id()
    path = f"users/{uid}/notices/{notice_id}"
    if key and store.get(path):
        return
    doc = {
        "kind": kind,
        "title": title,
        "detail": note if note is not None else detail,
        "link": link,
        "linkLabel": link_label,
        "read": False,
        "createdAt": iso(),
    }
    if values is not None:
        doc["title"] = fill(title, values, time_zone=time_zone, translate=translate)
        if note is None and detail:
            doc["detail"] = fill(detail, values, time_zone=time_zone, translate=translate)
        pattern_detail = None if note is not None else detail
        doc["text"] = {"title": title, "detail": pattern_detail, "values": values, "translate": list(translate)}
    store.set(path, doc)
