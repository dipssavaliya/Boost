import secrets

from fastapi import APIRouter, Depends, Header

from ..config import get_settings
from ..errors import Forbidden
from ..store import Store, get_store
from .runner import run_all

router = APIRouter(prefix="/api/jobs", tags=["jobs"], include_in_schema=False)


@router.post("/run")
def run(x_jobs_key: str | None = Header(default=None), store: Store = Depends(get_store)):
    """Called every few minutes by a scheduler when Boost is hosted."""
    expected = get_settings().jobs_key
    if not expected or not x_jobs_key or not secrets.compare_digest(expected, x_jobs_key):
        raise Forbidden("Not allowed.")
    return run_all(store)
