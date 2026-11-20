from typing import Literal

from pydantic import Field

from ..common.model import ApiModel

Provider = Literal["google", "outlook", "icloud"]
ConnectionStatus = Literal["connected", "off", "error", "not-set-up"]


class Connection(ApiModel):
    provider: Provider
    name: str
    status: ConnectionStatus
    mode: Literal["two-way", "import"]
    account: str | None = None
    last_sync: str | None = None
    error: str | None = None
    detail: str


class StartResult(ApiModel):
    url: str


class AppleIn(ApiModel):
    apple_id: str = Field(min_length=3, max_length=120)
    app_password: str = Field(min_length=8, max_length=64)


class SyncResult(ApiModel):
    imported: int = 0
    sent: int = 0
    removed: int = 0
    # Boost tasks that were moved or renamed in the calendar and changed here to match
    updated: int = 0
    connections: list[Connection]
