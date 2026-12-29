from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class SchoolBrandingPayload(BaseModel):
    school_name: str | None = None
    short_name: str | None = None
    school_code: str | None = None
    tagline: str | None = None
    logo_url: str | None = None
    banner_url: str | None = None
    favicon_url: str | None = None
    background_image_url: str | None = None
    principal_signature_url: str | None = None
    official_seal_url: str | None = None
    report_card_header_url: str | None = None
    certificate_header_url: str | None = None
    website: str | None = None
    email: str | None = None
    phone: str | None = None
    address: str | None = None
    principal_name: str | None = None
    established_year: int | None = None
    primary_color: str | None = None
    secondary_color: str | None = None
    accent_color: str | None = None
    theme: Literal["light", "dark", "auto"] | None = None
    welcome_message: str | None = None
    footer_text: str | None = None
    portal_name: str | None = None


class SchoolPortalSettingsPayload(BaseModel):
    academic_year: str | None = None
    attendance_rules: dict[str, Any] = Field(default_factory=dict)
    working_days: list[str] = Field(default_factory=list)
    periods_per_day: int | None = None
    exam_pattern: str | None = None
    grade_system: str | None = None
    notification_preferences: dict[str, Any] = Field(default_factory=dict)
    language: str | None = None
    timezone: str | None = None


class SchoolPreferencesPayload(BaseModel):
    default_currency: str | None = None
    date_format: str | None = None
    time_format: str | None = None
    language: str | None = None
    timezone: str | None = None
    session_start: str | None = None
    session_end: str | None = None


class SchoolDomainSettingsPayload(BaseModel):
    custom_domain: str | None = None
    subdomain: str | None = None
    ssl_status: str | None = None
    verification_status: str | None = None


class SchoolTemplatePayload(BaseModel):
    templates: dict[str, str] = Field(default_factory=dict)


class SchoolBrandAssetResponse(BaseModel):
    id: str
    asset_type: str
    file_name: str
    public_url: str
    content_type: str | None = None
    size_bytes: int = 0
    bucket: str
    storage_path: str
    created_at: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class ManageableSchoolSummaryResponse(BaseModel):
    id: str
    name: str
    short_name: str | None = None
    slug: str
    school_code: str
    timezone: str
    contact_email: str | None = None
    contact_phone: str | None = None
    logo_url: str | None = None
    status: str | None = None
    is_active: bool = True


class ManageableSchoolListResponse(BaseModel):
    items: list[ManageableSchoolSummaryResponse] = Field(default_factory=list)
    total_count: int = 0


class SchoolStorageOverviewResponse(BaseModel):
    total_files: int = 0
    total_size_bytes: int = 0
    total_size_mb: float = 0
    assets: list[SchoolBrandAssetResponse] = Field(default_factory=list)


class SchoolBackupRequestPayload(BaseModel):
    notes: str | None = None


class SchoolBackupHistoryItem(BaseModel):
    id: str
    request_type: str
    status: str
    download_url: str | None = None
    notes: str | None = None
    created_at: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class SchoolBackupHistoryResponse(BaseModel):
    items: list[SchoolBackupHistoryItem] = Field(default_factory=list)
    total_count: int = 0


class SchoolSelfServiceProfileResponse(BaseModel):
    school_id: str
    branding: dict[str, Any] = Field(default_factory=dict)
    portal_settings: dict[str, Any] = Field(default_factory=dict)
    domain_settings: dict[str, Any] = Field(default_factory=dict)
    email_templates: dict[str, str] = Field(default_factory=dict)
    messaging_templates: dict[str, str] = Field(default_factory=dict)
    preferences: dict[str, Any] = Field(default_factory=dict)
    assets: list[SchoolBrandAssetResponse] = Field(default_factory=list)
    storage: SchoolStorageOverviewResponse
    backups: SchoolBackupHistoryResponse
    school_summary: dict[str, Any] = Field(default_factory=dict)


class PublicSchoolBrandingResponse(BaseModel):
    school_name: str
    portal_name: str
    logo_url: str | None = None
    banner_url: str | None = None
    favicon_url: str | None = None
    background_image_url: str | None = None
    tagline: str | None = None
    welcome_message: str | None = None
    footer_text: str | None = None
    primary_color: str
    secondary_color: str
    accent_color: str
    theme: str
    subdomain: str | None = None
    custom_domain: str | None = None


# ---------------------------------------------------------------------------
# About Us page
# ---------------------------------------------------------------------------

def _web_link(value: str | None) -> str | None:
    """Empty, or an http(s) web address. Anything else (javascript:, data:, ...) is refused."""
    if value is None:
        return None
    text = value.strip()
    if not text:
        return ""
    lowered = text.lower()
    if lowered.startswith(("http://", "https://")):
        return text
    if "://" in lowered or lowered.startswith(("javascript:", "data:", "vbscript:", "file:")):
        raise ValueError("Use a web address that starts with https://")
    return f"https://{text}"


class SchoolAboutGalleryItem(BaseModel):
    url: str = Field(..., max_length=1000)
    caption: str = Field(default="", max_length=150)

    @field_validator("url")
    @classmethod
    def _check_url(cls, value: str) -> str:
        link = _web_link(value)
        if not link:
            raise ValueError("Photo address is missing")
        return link


class SchoolAboutSocial(BaseModel):
    facebook: str = Field(default="", max_length=300)
    instagram: str = Field(default="", max_length=300)
    youtube: str = Field(default="", max_length=300)
    x: str = Field(default="", max_length=300)
    linkedin: str = Field(default="", max_length=300)
    whatsapp: str = Field(default="", max_length=30)

    @field_validator("facebook", "instagram", "youtube", "x", "linkedin")
    @classmethod
    def _check_link(cls, value: str) -> str:
        return _web_link(value) or ""

    @field_validator("whatsapp")
    @classmethod
    def _check_whatsapp(cls, value: str) -> str:
        text = value.strip()
        digits = "".join(ch for ch in text if ch.isdigit())
        if text and len(digits) < 10:
            raise ValueError("Enter a WhatsApp number with at least 10 digits")
        return text


class SchoolAboutShow(BaseModel):
    introduction: bool = True
    principal: bool = True
    vision_mission: bool = True
    facilities: bool = True
    achievements: bool = True
    gallery: bool = True
    contact: bool = True
    social: bool = True
    help: bool = True


class SchoolAboutPayload(BaseModel):
    introduction: str | None = Field(default=None, max_length=5000)
    principal_message: str | None = Field(default=None, max_length=5000)
    principal_photo_url: str | None = Field(default=None, max_length=1000)
    vision: str | None = Field(default=None, max_length=2000)
    mission: str | None = Field(default=None, max_length=2000)
    facilities: list[str] | None = Field(default=None, max_length=40)
    achievements: list[str] | None = Field(default=None, max_length=40)
    gallery: list[SchoolAboutGalleryItem] | None = Field(default=None, max_length=24)
    map_link: str | None = Field(default=None, max_length=1000)
    office_hours: str | None = Field(default=None, max_length=200)
    social: SchoolAboutSocial | None = None
    help_name: str | None = Field(default=None, max_length=120)
    help_phone: str | None = Field(default=None, max_length=30)
    help_email: str | None = Field(default=None, max_length=200)
    show: SchoolAboutShow | None = None

    @field_validator("principal_photo_url", "map_link")
    @classmethod
    def _check_links(cls, value: str | None) -> str | None:
        return _web_link(value)

    @field_validator("facilities", "achievements")
    @classmethod
    def _check_items(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        items = [item.strip() for item in value if item and item.strip()]
        if any(len(item) > 300 for item in items):
            raise ValueError("Keep each item under 300 characters")
        return items


class SchoolAboutIdentity(BaseModel):
    school_name: str = ""
    short_name: str = ""
    portal_name: str = ""
    tagline: str = ""
    logo_url: str = ""
    banner_url: str = ""
    principal_name: str = ""
    established_year: int | None = None
    address: str = ""
    phone: str = ""
    email: str = ""
    website: str = ""


class SchoolAboutContent(BaseModel):
    introduction: str = ""
    principal_message: str = ""
    principal_photo_url: str = ""
    vision: str = ""
    mission: str = ""
    facilities: list[str] = Field(default_factory=list)
    achievements: list[str] = Field(default_factory=list)
    gallery: list[dict[str, str]] = Field(default_factory=list)
    map_link: str = ""
    office_hours: str = ""
    social: dict[str, str] = Field(default_factory=dict)
    help_name: str = ""
    help_phone: str = ""
    help_email: str = ""
    show: dict[str, bool] = Field(default_factory=dict)


class SchoolAboutResponse(BaseModel):
    school_id: str
    school: SchoolAboutIdentity
    about: SchoolAboutContent
    updated_at: str | None = None
    can_edit: bool = False
