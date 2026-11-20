"""A small storage interface over Firestore.

Paths look like Firestore paths: "users/{uid}" is a document, "users/{uid}/tasks" is a collection.
Documents are plain dicts; reads return them with an "id" key added.

Queries stay within what Firestore's single-field indexes can answer, so no composite index is
ever needed: equality filters on any fields, or a range on one field (optionally sorted by that same
field). Anything else is sorted in Python. The test store refuses other queries, the way Firestore
would.
"""

import uuid
from abc import ABC, abstractmethod
from collections.abc import Iterable
from typing import Any

Where = tuple[str, str, Any]  # (field, "==" | "in" | "array_contains" | "<" | "<=" | ">" | ">=", value)
EQUAL = ("==", "in", "array_contains")


class AlreadyExists(Exception):
    """create() found a document already at that path."""


class NeedsIndex(Exception):
    """A query Firestore can only answer with a composite index."""


def check_query(where: Iterable[Where], order_by: str | None) -> None:
    """Refuses a query that would need a composite index in Firestore."""
    ranged = {field for field, op, _ in where if op not in EQUAL}
    equal = {field for field, op, _ in where if op in EQUAL}
    if len(ranged) > 1:
        raise NeedsIndex(f"A range on more than one field ({', '.join(sorted(ranged))}) needs a composite index.")
    if ranged and equal:
        raise NeedsIndex("A range on one field together with a filter on another needs a composite index.")
    if order_by and (ranged | equal) - {order_by}:
        raise NeedsIndex("Sorting by one field while filtering on another needs a composite index.")


class Store(ABC):
    @abstractmethod
    def get(self, path: str) -> dict | None: ...

    @abstractmethod
    def set(self, path: str, data: dict) -> dict:
        """Create or replace a document."""

    @abstractmethod
    def update(self, path: str, changes: dict) -> dict | None:
        """Change some fields of an existing document. Returns None if it doesn't exist."""

    @abstractmethod
    def create(self, path: str, data: dict) -> dict:
        """Create a document. Raises AlreadyExists if one is already there (two quick clicks)."""

    @abstractmethod
    def update_if(self, path: str, expected: dict, changes: dict) -> dict | None:
        """Change some fields only if the expected fields still have those values.

        Returns the changed document, or None if it is missing or changed meanwhile.
        """

    @abstractmethod
    def delete(self, path: str) -> None: ...

    @abstractmethod
    def query(
        self,
        collection: str,
        where: Iterable[Where] = (),
        limit: int | None = None,
        order_by: str | None = None,
        descending: bool = False,
    ) -> list[dict]: ...

    @abstractmethod
    def query_group(self, name: str, where: Iterable[Where] = (), limit: int | None = None) -> list[dict]:
        """Every collection called `name`, under any parent. Results carry their full "path"."""

    def delete_collection(self, collection: str) -> int:
        count = 0
        for doc in self.query(collection):
            self.delete(f"{collection}/{doc['id']}")
            count += 1
        return count

    @staticmethod
    def new_id() -> str:
        return uuid.uuid4().hex[:20]


def doc_id(path: str) -> str:
    return path.rsplit("/", 1)[-1]


RANGE = {
    "<": lambda a, b: a < b,
    "<=": lambda a, b: a <= b,
    ">": lambda a, b: a > b,
    ">=": lambda a, b: a >= b,
}


def matches(doc: dict, where: Iterable[Where]) -> bool:
    for field, op, value in where:
        current = doc.get(field)
        if op == "==" and current != value:
            return False
        if op == "in" and current not in value:
            return False
        if op == "array_contains" and value not in (current or []):
            return False
        if op in RANGE and (current is None or not RANGE[op](current, value)):
            return False
        if op not in ("==", "in", "array_contains", *RANGE):
            raise ValueError(f"Unsupported filter: {op}")
    return True
