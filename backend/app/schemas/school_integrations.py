"""External exam connections (platform admin)."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field


class SchoolIntegrationResponse(BaseModel):
    provider: str
    name: str
    enabled: bool
    base_url: Optional[str] = None
    has_key: bool
    key_hint: Optional[str] = None
    last_checked_at: Optional[datetime] = None
    last_check_ok: Optional[bool] = None
    last_check_message: Optional[str] = None
    updated_at: Optional[datetime] = None


class SchoolIntegrationUpdateRequest(BaseModel):
    enabled: Optional[bool] = None
    base_url: Optional[str] = Field(default=None, max_length=300)
    # A new key replaces the saved one; leave empty to keep it.
    api_key: Optional[str] = Field(default=None, max_length=500)
    clear_key: bool = False
