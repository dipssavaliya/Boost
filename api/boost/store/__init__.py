from functools import lru_cache

from ..config import get_settings
from .base import Store


@lru_cache
def _store() -> Store:
    if get_settings().store == "memory":
        from .memory import MemoryStore

        return MemoryStore()
    from .firestore import FirestoreStore

    return FirestoreStore()


def get_store() -> Store:
    """FastAPI dependency. Tests replace it with a fresh MemoryStore."""
    return _store()


__all__ = ["Store", "get_store"]
