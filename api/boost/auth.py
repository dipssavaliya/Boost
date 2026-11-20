"""Who is calling. Every request carries a Firebase sign-in token; the API checks it here."""

from dataclasses import dataclass
from datetime import timedelta

from fastapi import Depends, Header

from .common.clock import iso, now, parse_iso
from .errors import AppError
from .store import Store, get_store


@dataclass(frozen=True)
class CurrentUser:
    uid: str
    email: str
    name: str
    email_verified: bool = False


class NotSignedIn(AppError):
    def __init__(self, message: str = "Please sign in again."):
        super().__init__(401, "not_signed_in", message)


def _verify(token: str) -> CurrentUser:
    from firebase_admin import auth

    from .firebase_app import firebase

    try:
        claims = auth.verify_id_token(token, app=firebase(), clock_skew_seconds=10)
    except auth.ExpiredIdTokenError as exc:
        raise NotSignedIn("Your sign-in has expired. Please sign in again.") from exc
    except Exception as exc:  # invalid, revoked, wrong project...
        raise NotSignedIn() from exc
    email = claims.get("email", "")
    return CurrentUser(
        uid=claims["uid"],
        email=email,
        name=claims.get("name") or email.split("@")[0],
        email_verified=bool(claims.get("email_verified")),
    )


class SignedOutHere(AppError):
    def __init__(self):
        super().__init__(
            401, "signed_out", "You were signed out on this device from another device. Please sign in again."
        )


def check_device(store: Store, uid: str, device_id: str | None) -> None:
    """Each browser or app registers itself once. "Sign out others" marks the rest as signed out."""
    if not device_id:
        return
    path = f"users/{uid}/devices/{device_id[:40]}"
    device = store.get(path)
    if device is None:
        return
    if device.get("signedOut"):
        raise SignedOutHere()
    seen = device.get("lastSeen")
    if not seen or parse_iso(seen) < now() - timedelta(minutes=10):
        store.update(path, {"lastSeen": iso()})


def current_user(
    authorization: str | None = Header(default=None),
    x_boost_device: str | None = Header(default=None),
    store: Store = Depends(get_store),
) -> CurrentUser:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise NotSignedIn()
    user = _verify(authorization.split(" ", 1)[1].strip())
    check_device(store, user.uid, x_boost_device)
    return user


User = Depends(current_user)
