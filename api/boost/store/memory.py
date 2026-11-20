import copy
import threading
from collections.abc import Iterable

from .base import AlreadyExists, Store, Where, check_query, doc_id, matches


class MemoryStore(Store):
    """Keeps documents in this process. Used by the tests; nothing is saved to disk."""

    def __init__(self) -> None:
        self._docs: dict[str, dict] = {}
        self._lock = threading.Lock()

    def get(self, path: str) -> dict | None:
        with self._lock:
            doc = self._docs.get(path)
            return {**copy.deepcopy(doc), "id": doc_id(path)} if doc is not None else None

    def set(self, path: str, data: dict) -> dict:
        clean = {k: v for k, v in data.items() if k != "id"}
        with self._lock:
            self._docs[path] = copy.deepcopy(clean)
        return {**copy.deepcopy(clean), "id": doc_id(path)}

    def create(self, path: str, data: dict) -> dict:
        clean = {k: v for k, v in data.items() if k != "id"}
        with self._lock:
            if path in self._docs:
                raise AlreadyExists(path)
            self._docs[path] = copy.deepcopy(clean)
        return {**copy.deepcopy(clean), "id": doc_id(path)}

    def update_if(self, path: str, expected: dict, changes: dict) -> dict | None:
        with self._lock:
            doc = self._docs.get(path)
            if doc is None or any(doc.get(k) != v for k, v in expected.items()):
                return None
            doc.update(copy.deepcopy({k: v for k, v in changes.items() if k != "id"}))
            return {**copy.deepcopy(doc), "id": doc_id(path)}

    def update(self, path: str, changes: dict) -> dict | None:
        with self._lock:
            doc = self._docs.get(path)
            if doc is None:
                return None
            doc.update(copy.deepcopy({k: v for k, v in changes.items() if k != "id"}))
            return {**copy.deepcopy(doc), "id": doc_id(path)}

    def delete(self, path: str) -> None:
        with self._lock:
            self._docs.pop(path, None)

    def query(
        self,
        collection: str,
        where: Iterable[Where] = (),
        limit: int | None = None,
        order_by: str | None = None,
        descending: bool = False,
    ) -> list[dict]:
        where = list(where)
        check_query(where, order_by)
        prefix = collection.rstrip("/") + "/"
        depth = prefix.count("/")
        with self._lock:
            found = [
                {**copy.deepcopy(doc), "id": doc_id(path)}
                for path, doc in self._docs.items()
                if path.startswith(prefix) and path.count("/") == depth and matches(doc, where)
            ]
        if order_by:
            # Like Firestore, documents without the field are left out of a sorted query.
            found = sorted(
                (d for d in found if d.get(order_by) is not None), key=lambda d: d[order_by], reverse=descending
            )
        return found[:limit] if limit else found

    def query_group(self, name: str, where: Iterable[Where] = (), limit: int | None = None) -> list[dict]:
        where = list(where)
        check_query(where, None)
        with self._lock:
            found = []
            for path, doc in self._docs.items():
                parts = path.split("/")
                if len(parts) >= 2 and len(parts) % 2 == 0 and parts[-2] == name and matches(doc, where):
                    found.append({**copy.deepcopy(doc), "id": doc_id(path), "path": path})
        return found[:limit] if limit else found

    def clear(self) -> None:
        with self._lock:
            self._docs.clear()
