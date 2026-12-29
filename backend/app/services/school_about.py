"""About Us page of a school.

What the school is (name, logo, tagline, principal, address, phone, email, website) is already
kept in School Branding, so it is read from there and never stored twice. The rest of the page
(introduction, principal's message, vision and mission, facilities, achievements, photos,
map link, office hours, social links, help contact and which parts to show) is kept under
``about`` in the ``metadata`` of the school's existing ``school_self_service_profiles`` row.
Every read and write is for one school only.
"""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from typing import Any

from app.services import school_self_service as sss

SECTION_KEYS = (
    "introduction",
    "principal",
    "vision_mission",
    "facilities",
    "achievements",
    "gallery",
    "contact",
    "social",
    "help",
)

SOCIAL_KEYS = ("facebook", "instagram", "youtube", "x", "linkedin", "whatsapp")

DEFAULT_ABOUT: dict[str, Any] = {
    "introduction": "",
    "principal_message": "",
    "principal_photo_url": "",
    "vision": "",
    "mission": "",
    "facilities": [],
    "achievements": [],
    "gallery": [],
    "map_link": "",
    "office_hours": "",
    "social": {key: "" for key in SOCIAL_KEYS},
    "help_name": "",
    "help_phone": "",
    "help_email": "",
    "show": {key: True for key in SECTION_KEYS},
}

# Fields of School Branding shown on the About Us page (read-only there).
IDENTITY_KEYS = (
    "school_name",
    "short_name",
    "portal_name",
    "tagline",
    "logo_url",
    "banner_url",
    "principal_name",
    "established_year",
    "address",
    "phone",
    "email",
    "website",
)


def _profile_row(school_id: str) -> dict[str, Any]:
    rows = list(
        sss._public_table("school_self_service_profiles")
        .select("*")
        .eq("school_id", school_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else {}


def _clean_about(value: Any) -> dict[str, Any]:
    """Saved About data on top of the defaults, keeping only known keys."""
    stored = sss._json_dict(value)
    about = deepcopy(DEFAULT_ABOUT)
    for key in about:
        if key not in stored:
            continue
        if key == "social":
            social = sss._json_dict(stored.get("social"))
            about["social"] = {k: sss._normalize(social.get(k)) for k in SOCIAL_KEYS}
        elif key == "show":
            show = sss._json_dict(stored.get("show"))
            about["show"] = {k: bool(show.get(k, True)) for k in SECTION_KEYS}
        elif key in ("facilities", "achievements"):
            items = stored.get(key) if isinstance(stored.get(key), list) else []
            about[key] = [sss._normalize(item) for item in items if sss._normalize(item)]
        elif key == "gallery":
            items = stored.get("gallery") if isinstance(stored.get("gallery"), list) else []
            about["gallery"] = [
                {"url": sss._normalize(item.get("url")), "caption": sss._normalize(item.get("caption"))}
                for item in items
                if isinstance(item, dict) and sss._normalize(item.get("url"))
            ]
        else:
            about[key] = sss._normalize(stored.get(key))
    return about


def _identity(school_id: str, profile_row: dict[str, Any]) -> dict[str, Any]:
    """The school's details exactly as School Branding shows them."""
    school = sss._load_school_row(school_id)
    branding = sss._merge_dict(
        sss._merge_dict_without_blank_strings(
            sss._merge_dict(deepcopy(sss.DEFAULT_BRANDING), sss._school_master_branding_seed(school)),
            sss._json_dict(profile_row.get("branding")),
        ),
        sss._branding_from_assets(sss._list_assets(school_id)),
    )
    branding.update(sss._school_live_identity(school))
    identity = {key: branding.get(key) for key in IDENTITY_KEYS}
    identity["school_name"] = sss._normalize(identity.get("school_name")) or sss._normalize(school.get("name"))
    for key in IDENTITY_KEYS:
        if key == "established_year":
            identity[key] = sss._year_or_none(identity.get(key))
        else:
            identity[key] = sss._normalize(identity.get(key))
    return identity


def get_about(school_id: str) -> dict[str, Any]:
    row = _profile_row(school_id)
    metadata = sss._json_dict(row.get("metadata"))
    return {
        "school_id": school_id,
        "school": _identity(school_id, row),
        "about": _clean_about(metadata.get("about")),
        "updated_at": sss._json_dict(metadata.get("about_meta")).get("updated_at"),
    }


def update_about(school_id: str, payload: dict[str, Any], *, actor_profile_id: str | None) -> dict[str, Any]:
    row = sss._upsert_profile_row(school_id, actor_profile_id=actor_profile_id)
    metadata = sss._json_dict(row.get("metadata"))
    current = _clean_about(metadata.get("about"))
    merged = {**current, **{key: value for key, value in payload.items() if key in DEFAULT_ABOUT}}
    metadata["about"] = _clean_about(merged)
    metadata["about_meta"] = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "updated_by": actor_profile_id,
    }
    sss._public_table("school_self_service_profiles").update(
        {"metadata": metadata, "updated_by": actor_profile_id}
    ).eq("school_id", school_id).execute()
    sss._record_audit(school_id, actor_profile_id, "school.about.updated", {"fields": sorted(payload.keys())})
    return get_about(school_id)
