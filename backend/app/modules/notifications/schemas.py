"""Request models for the Notifications API (pydantic 2.5 compatible)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, Field

from app.modules.notifications import config as cfg


class AudienceModel(BaseModel):
    scope: str = "school"
    roles: list[str] = Field(default_factory=list)
    batch_ids: list[str] = Field(default_factory=list)
    profile_ids: list[str] = Field(default_factory=list)


class CampaignCreate(BaseModel):
    title: str = Field(min_length=1, max_length=cfg.MAX_TITLE)
    body: str = Field(min_length=1, max_length=cfg.MAX_BODY)
    category: str = "general"
    priority: str = "normal"
    audience: Optional[AudienceModel] = None
    action_url: Optional[str] = None
    scheduled_for: Optional[datetime] = None


class CampaignUpdate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=cfg.MAX_TITLE)
    body: Optional[str] = Field(default=None, max_length=cfg.MAX_BODY)
    category: Optional[str] = None
    priority: Optional[str] = None
    audience: Optional[AudienceModel] = None
    action_url: Optional[str] = None
    scheduled_for: Optional[datetime] = None
    clear_schedule: bool = False


class PreferenceItem(BaseModel):
    category: str
    in_app_enabled: bool = True
    push_enabled: bool = True


class PreferencesUpdate(BaseModel):
    preferences: list[PreferenceItem] = Field(default_factory=list)


class PushKeys(BaseModel):
    p256dh: str
    auth: str


class PushSubscriptionCreate(BaseModel):
    endpoint: str
    keys: PushKeys
    device_label: Optional[str] = None


class PushUnsubscribeRequest(BaseModel):
    endpoint: str


class TemplateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=cfg.MAX_TEMPLATE_NAME)
    category: str = "general"
    priority: str = "normal"
    title: str = Field(min_length=1, max_length=cfg.MAX_TITLE)
    body: str = Field(min_length=1, max_length=cfg.MAX_BODY)
    action_url: Optional[str] = None


class TemplateUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=cfg.MAX_TEMPLATE_NAME)
    category: Optional[str] = None
    priority: Optional[str] = None
    title: Optional[str] = Field(default=None, max_length=cfg.MAX_TITLE)
    body: Optional[str] = Field(default=None, max_length=cfg.MAX_BODY)
    action_url: Optional[str] = None


class EventCreate(BaseModel):
    event_type: str
    idempotency_key: str = Field(min_length=1, max_length=200)
    payload: dict[str, Any] = Field(default_factory=dict)
