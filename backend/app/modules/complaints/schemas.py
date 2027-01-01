"""Request models for the Complaint & Suggestion API (pydantic 2.x)."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field

from app.modules.complaints import config as cfg


class AttachmentInput(BaseModel):
    file_name: str = Field(min_length=1, max_length=cfg.MAX_FILENAME)
    mime_type: str = Field(min_length=1, max_length=127)
    data_base64: str = Field(min_length=1, max_length=3_000_000)


class TicketCreate(BaseModel):
    ticket_type: str = Field(min_length=1, max_length=20)
    title: str = Field(min_length=1, max_length=cfg.MAX_TITLE)
    description: str = Field(min_length=1, max_length=cfg.MAX_DESCRIPTION)
    category: str = Field(min_length=1, max_length=40)
    priority: str = Field(default="medium", max_length=20)
    student_id: Optional[str] = Field(default=None, max_length=64)
    attachments: list[AttachmentInput] = Field(default_factory=list, max_length=cfg.MAX_ATTACHMENTS)


class MessageCreate(BaseModel):
    body: str = Field(min_length=1, max_length=cfg.MAX_MESSAGE)
    attachments: list[AttachmentInput] = Field(default_factory=list, max_length=cfg.MAX_ATTACHMENTS)


class StatusUpdate(BaseModel):
    status: str = Field(min_length=1, max_length=30)


class AssignRequest(BaseModel):
    staff_profile_id: str = Field(min_length=1, max_length=64)


class PermissionUpdate(BaseModel):
    can_handle: bool
