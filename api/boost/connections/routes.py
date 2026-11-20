from urllib.parse import quote

from fastapi import APIRouter, Depends
from fastapi.responses import RedirectResponse

from ..account.service import load_profile
from ..auth import CurrentUser, current_user
from ..config import get_settings
from ..errors import AppError
from ..store import Store, get_store
from .models import AppleIn, Connection, StartResult, SyncResult
from .service import Connections

router = APIRouter(prefix="/api/connections", tags=["connections"])


def connections_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Connections:
    profile = load_profile(store, user)
    return Connections(store, user.uid, profile.time_zone)


@router.get("", response_model=list[Connection])
def list_connections(connections: Connections = Depends(connections_for)):
    return connections.overview()


@router.post("/sync", response_model=SyncResult)
def sync_all(connections: Connections = Depends(connections_for)):
    totals = connections.sync_all()
    return SyncResult(**totals, connections=connections.overview())


@router.post("/{provider}/start", response_model=StartResult)
def start(provider: str, back: str = "settings", connections: Connections = Depends(connections_for)):
    return StartResult(url=connections.start(provider, back))


@router.get("/{provider}/callback", include_in_schema=False)
def callback(
    provider: str,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    store: Store = Depends(get_store),
):
    """The calendar service sends the student back here after they agree (or say no)."""
    back = get_settings().app_url.rstrip("/") + Connections.back_page(store, state)
    if error or not code or not state:
        return RedirectResponse(f"{back}?connection=cancelled&provider={provider}")
    try:
        uid = Connections.finish(store, provider, code, state)
        profile = store.get(f"users/{uid}") or {}
        Connections(store, uid, profile.get("timeZone")).sync(provider)
    except AppError as exc:
        return RedirectResponse(f"{back}?connection=failed&provider={provider}&message={quote(exc.message)}")
    return RedirectResponse(f"{back}?connection=done&provider={provider}")


@router.post("/{provider}/apple", response_model=Connection)
def connect_apple(provider: str, data: AppleIn, connections: Connections = Depends(connections_for)):
    return connections.connect_apple(provider, data.apple_id, data.app_password)


@router.post("/{provider}/sync", response_model=SyncResult)
def sync_one(provider: str, connections: Connections = Depends(connections_for)):
    result = connections.sync(provider)
    return SyncResult(**{k: v for k, v in result.items() if k != "error"}, connections=connections.overview())


@router.delete("/{provider}", status_code=204)
def disconnect(provider: str, connections: Connections = Depends(connections_for)):
    connections.disconnect(provider)
