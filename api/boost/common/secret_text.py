"""Encrypts private notes before they are saved, so they can't be read in the database console."""

from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken

from ..config import get_settings

PREFIX = "enc1:"


@lru_cache
def _fernet() -> Fernet | None:
    key = get_settings().data_key.strip()
    if not key:
        return None
    return Fernet(key.encode())


def seal(text: str | None) -> str | None:
    if not text:
        return text
    f = _fernet()
    if f is None:
        return text
    return PREFIX + f.encrypt(text.encode()).decode()


def unseal(value: str | None) -> str | None:
    if not value or not value.startswith(PREFIX):
        return value
    f = _fernet()
    if f is None:
        return ""
    try:
        return f.decrypt(value[len(PREFIX) :].encode()).decode()
    except InvalidToken:
        return ""


def new_key() -> str:
    return Fernet.generate_key().decode()
