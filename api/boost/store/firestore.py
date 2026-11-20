from collections.abc import Iterable

from google.api_core.exceptions import AlreadyExists as TakenError
from google.cloud import firestore as gcf
from google.cloud.firestore_v1.base_query import FieldFilter

from .base import AlreadyExists, Store, Where

_OPS = {"==": "==", "in": "in", "array_contains": "array_contains", "<": "<", "<=": "<=", ">": ">", ">=": ">="}


class FirestoreStore(Store):
    def __init__(self) -> None:
        from firebase_admin import firestore

        from ..firebase_app import firebase

        self._db = firestore.client(firebase())

    def get(self, path: str) -> dict | None:
        snap = self._db.document(path).get()
        if not snap.exists:
            return None
        return {**(snap.to_dict() or {}), "id": snap.id}

    def set(self, path: str, data: dict) -> dict:
        clean = {k: v for k, v in data.items() if k != "id"}
        self._db.document(path).set(clean)
        return {**clean, "id": path.rsplit("/", 1)[-1]}

    def create(self, path: str, data: dict) -> dict:
        clean = {k: v for k, v in data.items() if k != "id"}
        try:
            self._db.document(path).create(clean)
        except TakenError as err:
            raise AlreadyExists(path) from err
        return {**clean, "id": path.rsplit("/", 1)[-1]}

    def update_if(self, path: str, expected: dict, changes: dict) -> dict | None:
        ref = self._db.document(path)
        clean = {k: v for k, v in changes.items() if k != "id"}

        @gcf.transactional
        def attempt(transaction) -> dict | None:
            snap = ref.get(transaction=transaction)
            if not snap.exists:
                return None
            current = snap.to_dict() or {}
            if any(current.get(k) != v for k, v in expected.items()):
                return None
            transaction.update(ref, clean)
            return {**current, **clean, "id": snap.id}

        return attempt(self._db.transaction())

    def update(self, path: str, changes: dict) -> dict | None:
        ref = self._db.document(path)
        if not ref.get().exists:
            return None
        ref.update({k: v for k, v in changes.items() if k != "id"})
        return self.get(path)

    def delete(self, path: str) -> None:
        self._db.document(path).delete()

    def query(
        self,
        collection: str,
        where: Iterable[Where] = (),
        limit: int | None = None,
        order_by: str | None = None,
        descending: bool = False,
    ) -> list[dict]:
        ref = self._db.collection(collection)
        for field, op, value in where:
            ref = ref.where(filter=FieldFilter(field, _OPS[op], value))
        if order_by:
            ref = ref.order_by(order_by, direction=gcf.Query.DESCENDING if descending else gcf.Query.ASCENDING)
        if limit:
            ref = ref.limit(limit)
        return [{**(snap.to_dict() or {}), "id": snap.id} for snap in ref.stream()]

    def query_group(self, name: str, where: Iterable[Where] = (), limit: int | None = None) -> list[dict]:
        ref = self._db.collection_group(name)
        for field, op, value in where:
            ref = ref.where(filter=FieldFilter(field, _OPS[op], value))
        if limit:
            ref = ref.limit(limit)
        return [{**(snap.to_dict() or {}), "id": snap.id, "path": snap.reference.path} for snap in ref.stream()]
