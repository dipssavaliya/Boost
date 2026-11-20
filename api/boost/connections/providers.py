"""Google Calendar and Outlook (Microsoft Graph) over OAuth 2.0, using plain HTTPS calls."""

import contextlib
import html
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import urlencode

import httpx

from ..config import get_settings
from ..errors import AppError

TIMEOUT = 20.0

# A private property on Outlook events that holds the Boost task id.
TASK_PROPERTY = "String {66f5a359-4659-4830-9070-00047ec6ac6e} Name boostTaskId"


class ProviderError(AppError):
    def __init__(self, message: str = "The calendar service didn't answer. Please try again in a minute."):
        super().__init__(502, "calendar_unavailable", message)


class TokenRejected(ProviderError):
    """The calendar service no longer accepts the saved sign-in (it ran out, or the student took it back)."""

    def __init__(self):
        super().__init__("The connection needs to be made again. Press Disconnect, then Connect.")
        self.code = "reconnect_needed"


@dataclass
class ExternalEvent:
    id: str
    title: str
    start: str  # UTC ISO, or YYYY-MM-DD for all-day events
    end: str
    all_day: bool
    location: str | None = None
    join_url: str | None = None
    calendar: str | None = None
    boost_task_id: str | None = None
    description: str | None = None


def plain_text(value: str | None, limit: int = 2000) -> str | None:
    """An event description as plain text. Google sends HTML; links keep their address."""
    if not value:
        return None
    text = re.sub(r"<a\s[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", _link_text, value, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<\s*br\s*/?>|<\s*/?\s*(p|div|li|h\d)\b[^>]*>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text).replace("\xa0", " ")
    lines = [" ".join(line.split()) for line in text.splitlines()]
    cleaned = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    return cleaned[:limit] or None


def _link_text(match: re.Match) -> str:
    url, label = match.group(1), re.sub(r"<[^>]+>", "", match.group(2)).strip()
    return url if not label or label == url else f"{label} ({url})"


def _google_join_url(item: dict) -> str | None:
    if item.get("hangoutLink"):
        return item["hangoutLink"]
    for point in (item.get("conferenceData") or {}).get("entryPoints") or []:
        if point.get("entryPointType") == "video" and point.get("uri"):
            return point["uri"]
    return None


def _iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def redirect_uri(provider: str) -> str:
    return f"{get_settings().app_url.rstrip('/')}/api/connections/{provider}/callback"


def _call(method: str, url: str, **kwargs) -> httpx.Response:
    try:
        return httpx.request(method, url, timeout=TIMEOUT, **kwargs)
    except httpx.HTTPError as exc:
        raise ProviderError() from exc


def _check(res: httpx.Response) -> httpx.Response:
    if res.status_code == 401:
        raise TokenRejected()
    if res.status_code >= 400:
        raise ProviderError()
    return res


def _post_form(url: str, data: dict) -> dict:
    res = _call("POST", url, data=data)
    if res.status_code >= 400:
        if data.get("grant_type") == "refresh_token" and res.status_code in (400, 401):
            raise TokenRejected()  # "invalid_grant": the student removed Boost's access
        raise ProviderError("The calendar service turned down the connection. Please try connecting again.")
    return res.json()


def _deleted(res: httpx.Response) -> bool:
    """True when the event is gone (or was already gone)."""
    if res.status_code == 401:
        raise TokenRejected()
    return res.status_code < 300 or res.status_code in (404, 410)


class Google:
    key = "google"
    scopes = "openid email https://www.googleapis.com/auth/calendar.events"
    api = "https://www.googleapis.com/calendar/v3/calendars/primary/events"

    @staticmethod
    def ready() -> bool:
        s = get_settings()
        return bool(s.google_client_id and s.google_client_secret)

    def auth_url(self, state: str) -> str:
        s = get_settings()
        query = {
            "client_id": s.google_client_id,
            "redirect_uri": redirect_uri(self.key),
            "response_type": "code",
            "scope": self.scopes,
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            "state": state,
        }
        return "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(query)

    def exchange(self, code: str) -> dict:
        s = get_settings()
        return _post_form(
            "https://oauth2.googleapis.com/token",
            {
                "code": code,
                "client_id": s.google_client_id,
                "client_secret": s.google_client_secret,
                "redirect_uri": redirect_uri(self.key),
                "grant_type": "authorization_code",
            },
        )

    def refresh(self, refresh_token: str) -> dict:
        s = get_settings()
        return _post_form(
            "https://oauth2.googleapis.com/token",
            {
                "refresh_token": refresh_token,
                "client_id": s.google_client_id,
                "client_secret": s.google_client_secret,
                "grant_type": "refresh_token",
            },
        )

    def account(self, token: str) -> str | None:
        try:
            res = _call(
                "GET", "https://openidconnect.googleapis.com/v1/userinfo", headers={"Authorization": f"Bearer {token}"}
            )
        except ProviderError:
            return None
        return res.json().get("email") if res.status_code == 200 else None

    def events(self, token: str, start: datetime, end: datetime) -> list[ExternalEvent]:
        out: list[ExternalEvent] = []
        params = {
            "timeMin": _iso(start),
            "timeMax": _iso(end),
            "singleEvents": "true",
            "orderBy": "startTime",
            "maxResults": "250",
        }
        page = None
        while True:
            if page:
                params["pageToken"] = page
            res = _check(_call("GET", self.api, params=params, headers={"Authorization": f"Bearer {token}"}))
            data = res.json()
            out.extend(ev for ev in map(self._event, data.get("items", [])) if ev)
            page = data.get("nextPageToken")
            if not page:
                return out

    @staticmethod
    def _event(item: dict) -> ExternalEvent | None:
        # Left out: deleted events, "working from" markers, and invitations the student said no to.
        if item.get("status") == "cancelled" or item.get("eventType") == "workingLocation":
            return None
        if any(a.get("self") and a.get("responseStatus") == "declined" for a in item.get("attendees", [])):
            return None
        start_v, end_v = item.get("start", {}), item.get("end", {})
        all_day = "date" in start_v
        private = item.get("extendedProperties", {}).get("private", {})
        return ExternalEvent(
            id=item["id"],
            title=item.get("summary") or "Busy",
            start=start_v.get("date") if all_day else _iso(datetime.fromisoformat(start_v["dateTime"])),
            end=end_v.get("date") if all_day else _iso(datetime.fromisoformat(end_v["dateTime"])),
            all_day=all_day,
            location=item.get("location"),
            join_url=_google_join_url(item),
            calendar="Google Calendar",
            boost_task_id=private.get("boostTaskId"),
            description=plain_text(item.get("description")),
        )

    def find_event(self, token: str, event_id: str) -> ExternalEvent | None:
        """One event Boost sent earlier, wherever it is now. None when the student deleted it."""
        res = _call("GET", f"{self.api}/{event_id}", headers={"Authorization": f"Bearer {token}"})
        if res.status_code in (404, 410):
            return None
        return self._event(_check(res).json())

    def save_event(self, token: str, event_id: str | None, task_id: str, title: str, start: str, end: str) -> str:
        # A whole day is written as dates ("2026-11-13"); a time as a moment. The other field is cleared,
        # so a task can change from one to the other.
        whole_day = len(start) == 10
        body = {
            "summary": title,
            "start": {"date": start, "dateTime": None} if whole_day else {"dateTime": start, "date": None},
            "end": {"date": end, "dateTime": None} if whole_day else {"dateTime": end, "date": None},
            "extendedProperties": {"private": {"boostTaskId": task_id}},
        }
        headers = {"Authorization": f"Bearer {token}"}
        if event_id:
            res = _call("PATCH", f"{self.api}/{event_id}", json=body, headers=headers)
            if res.status_code not in (404, 410):
                _check(res)
                return event_id
        return _check(_call("POST", self.api, json=body, headers=headers)).json()["id"]

    def delete_event(self, token: str, event_id: str) -> bool:
        return _deleted(_call("DELETE", f"{self.api}/{event_id}", headers={"Authorization": f"Bearer {token}"}))

    def revoke(self, token: str) -> None:
        with contextlib.suppress(ProviderError):
            _call("POST", "https://oauth2.googleapis.com/revoke", params={"token": token})


class Outlook:
    key = "outlook"
    scopes = "offline_access User.Read Calendars.ReadWrite"
    base = "https://login.microsoftonline.com/common/oauth2/v2.0"
    graph = "https://graph.microsoft.com/v1.0"

    @staticmethod
    def ready() -> bool:
        s = get_settings()
        return bool(s.microsoft_client_id and s.microsoft_client_secret)

    def auth_url(self, state: str) -> str:
        s = get_settings()
        query = {
            "client_id": s.microsoft_client_id,
            "redirect_uri": redirect_uri(self.key),
            "response_type": "code",
            "response_mode": "query",
            "scope": self.scopes,
            "state": state,
        }
        return f"{self.base}/authorize?" + urlencode(query)

    def _token(self, data: dict) -> dict:
        s = get_settings()
        return _post_form(
            f"{self.base}/token",
            {
                **data,
                "client_id": s.microsoft_client_id,
                "client_secret": s.microsoft_client_secret,
                "scope": self.scopes,
            },
        )

    def exchange(self, code: str) -> dict:
        return self._token({"code": code, "redirect_uri": redirect_uri(self.key), "grant_type": "authorization_code"})

    def refresh(self, refresh_token: str) -> dict:
        return self._token({"refresh_token": refresh_token, "grant_type": "refresh_token"})

    def account(self, token: str) -> str | None:
        try:
            res = _call("GET", f"{self.graph}/me", headers={"Authorization": f"Bearer {token}"})
        except ProviderError:
            return None
        if res.status_code != 200:
            return None
        data = res.json()
        return data.get("mail") or data.get("userPrincipalName")

    fields = {
        "$select": "id,subject,start,end,isAllDay,location,onlineMeeting,isCancelled,responseStatus,"
        "bodyPreview,singleValueExtendedProperties",
        "$expand": f"singleValueExtendedProperties($filter=id eq '{TASK_PROPERTY}')",
    }

    def events(self, token: str, start: datetime, end: datetime) -> list[ExternalEvent]:
        out: list[ExternalEvent] = []
        url = f"{self.graph}/me/calendarView"
        params: dict | None = {"startDateTime": _iso(start), "endDateTime": _iso(end), "$top": "200", **self.fields}
        headers = {"Authorization": f"Bearer {token}", "Prefer": 'outlook.timezone="UTC"'}
        while url:
            res = _check(_call("GET", url, params=params, headers=headers))
            data = res.json()
            out.extend(ev for ev in map(self._event, data.get("value", [])) if ev)
            url, params = data.get("@odata.nextLink"), None
        return out

    @staticmethod
    def _event(item: dict) -> ExternalEvent | None:
        if item.get("isCancelled") or (item.get("responseStatus") or {}).get("response") == "declined":
            return None
        all_day = bool(item.get("isAllDay"))
        start_v = item["start"]["dateTime"][:19] + "Z"
        end_v = item["end"]["dateTime"][:19] + "Z"
        props = {p.get("id", ""): p.get("value") for p in item.get("singleValueExtendedProperties") or []}
        return ExternalEvent(
            id=item["id"],
            title=item.get("subject") or "Busy",
            start=start_v[:10] if all_day else start_v,
            end=end_v[:10] if all_day else end_v,
            all_day=all_day,
            location=(item.get("location") or {}).get("displayName") or None,
            join_url=(item.get("onlineMeeting") or {}).get("joinUrl"),
            calendar="Outlook",
            boost_task_id=next((v for k, v in props.items() if k.endswith("boostTaskId")), None),
            description=plain_text(item.get("bodyPreview")),
        )

    def find_event(self, token: str, event_id: str) -> ExternalEvent | None:
        """One event Boost sent earlier, wherever it is now. None when the student deleted it."""
        res = _call(
            "GET",
            f"{self.graph}/me/events/{event_id}",
            params=self.fields,
            headers={"Authorization": f"Bearer {token}", "Prefer": 'outlook.timezone="UTC"'},
        )
        if res.status_code in (404, 410):
            return None
        return self._event(_check(res).json())

    def save_event(self, token: str, event_id: str | None, task_id: str, title: str, start: str, end: str) -> str:
        whole_day = len(start) == 10
        body = {
            "subject": title,
            "isAllDay": whole_day,
            "start": {"dateTime": f"{start}T00:00:00" if whole_day else start.replace("Z", ""), "timeZone": "UTC"},
            "end": {"dateTime": f"{end}T00:00:00" if whole_day else end.replace("Z", ""), "timeZone": "UTC"},
            "singleValueExtendedProperties": [{"id": TASK_PROPERTY, "value": task_id}],
        }
        headers = {"Authorization": f"Bearer {token}"}
        if event_id:
            res = _call("PATCH", f"{self.graph}/me/events/{event_id}", json=body, headers=headers)
            if res.status_code not in (404, 410):
                _check(res)
                return event_id
        return _check(_call("POST", f"{self.graph}/me/events", json=body, headers=headers)).json()["id"]

    def delete_event(self, token: str, event_id: str) -> bool:
        res = _call("DELETE", f"{self.graph}/me/events/{event_id}", headers={"Authorization": f"Bearer {token}"})
        return _deleted(res)

    def revoke(self, token: str) -> None:
        """Microsoft has no token revoke call; the student can remove access in their account settings."""


OAUTH = {"google": Google(), "outlook": Outlook()}
