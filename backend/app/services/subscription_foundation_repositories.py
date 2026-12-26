"""Supabase repositories for Phase 0 subscription and entitlement foundation."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from app.schemas.subscription_entitlement import (
    EntitlementRuleCreate,
    EntitlementRuleUpdate,
    PlanChangeRequestCreate,
    PlanChangeRequestUpdate,
    PlanFeatureOverrideCreate,
    PlanFeatureOverrideUpdate,
    SchoolPlanCreate,
    SchoolPlanUpdate,
    UsageSnapshotCreate,
    UsageSnapshotResponse,
    UsageSnapshotUpdate,
)
from app.services.supabase_admin import get_supabase_admin_client


def _client():
    return get_supabase_admin_client()


def _public_table(name: str):
    return _client().table(name)


def _is_missing_table_error(exc: Exception, table_name: str) -> bool:
    message = str(exc)
    return (
        "PGRST205" in message
        or "schema cache" in message
        or f"Could not find the table 'public.{table_name}'" in message
    )


def _to_jsonable(value: Any) -> Any:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {k: _to_jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_to_jsonable(v) for v in value]
    return value


def _dump(model: Any) -> dict[str, Any]:
    data = model.model_dump(exclude_none=True) if hasattr(model, "model_dump") else dict(model or {})
    return _to_jsonable(data)


def _run_guarded(query: Any, table_name: str) -> list[dict[str, Any]]:
    try:
        return list(query.execute().data or [])
    except Exception as exc:
        if _is_missing_table_error(exc, table_name):
            return []
        raise


class EntitlementRuleRepository:
    table_name = "entitlement_rule"

    def list_rules(self, *, plan_tier: str | None = None) -> list[dict[str, Any]]:
        query = _public_table(self.table_name).select("*").order("plan_tier").order("resource_key")
        if plan_tier:
            query = query.eq("plan_tier", plan_tier)
        return _run_guarded(query, self.table_name)

    def create_rule(self, payload: EntitlementRuleCreate) -> dict[str, Any]:
        rows = _run_guarded(_public_table(self.table_name).insert(_dump(payload)), self.table_name)
        return dict(rows[0]) if rows else {}

    def update_rule(self, rule_id: str, payload: EntitlementRuleUpdate) -> dict[str, Any]:
        rows = _run_guarded(_public_table(self.table_name).update(_dump(payload)).eq("id", rule_id), self.table_name)
        return dict(rows[0]) if rows else {}


class SchoolPlanRepository:
    table_name = "school_plans"

    def get_plan(self, school_id: str) -> dict[str, Any] | None:
        try:
            rows = _public_table(self.table_name).select("*").eq("school_id", school_id).limit(1).execute().data or []
            return dict(rows[0]) if rows else None
        except Exception as exc:
            if _is_missing_table_error(exc, self.table_name):
                return None
            raise

    def list_plans(self) -> list[dict[str, Any]]:
        try:
            return list(_public_table(self.table_name).select("*").order("created_at", desc=True).execute().data or [])
        except Exception as exc:
            if _is_missing_table_error(exc, self.table_name):
                return []
            raise

    def create_plan(self, payload: SchoolPlanCreate) -> dict[str, Any]:
        try:
            rows = _public_table(self.table_name).insert(_dump(payload)).execute().data or []
            return dict(rows[0]) if rows else {}
        except Exception as exc:
            if _is_missing_table_error(exc, self.table_name):
                return {}
            raise

    def update_plan(self, school_id: str, payload: SchoolPlanUpdate) -> dict[str, Any]:
        try:
            rows = _public_table(self.table_name).update(_dump(payload)).eq("school_id", school_id).execute().data or []
            return dict(rows[0]) if rows else {}
        except Exception as exc:
            if _is_missing_table_error(exc, self.table_name):
                return {}
            raise


class PlanFeatureOverrideRepository:
    table_name = "plan_feature_overrides"

    def list_overrides(self, school_id: str) -> list[dict[str, Any]]:
        try:
            return list(
                _public_table(self.table_name)
                .select("*")
                .eq("school_id", school_id)
                .order("resource_key")
                .execute()
                .data
                or []
            )
        except Exception as exc:
            if _is_missing_table_error(exc, self.table_name):
                return []
            raise

    def create_override(self, payload: PlanFeatureOverrideCreate) -> dict[str, Any]:
        rows = _run_guarded(_public_table(self.table_name).insert(_dump(payload)), self.table_name)
        return dict(rows[0]) if rows else {}

    def update_override(self, override_id: str, payload: PlanFeatureOverrideUpdate) -> dict[str, Any]:
        rows = _run_guarded(_public_table(self.table_name).update(_dump(payload)).eq("id", override_id), self.table_name)
        return dict(rows[0]) if rows else {}

    def delete_override(self, override_id: str) -> None:
        _run_guarded(_public_table(self.table_name).delete().eq("id", override_id), self.table_name)


class UsageSnapshotRepository:
    table_name = "usage_snapshots"

    def create_snapshot(self, payload: UsageSnapshotCreate) -> UsageSnapshotResponse:
        rows = _run_guarded(_public_table(self.table_name).insert(_dump(payload)), self.table_name)
        return UsageSnapshotResponse.model_validate(rows[0])

    def get_snapshot(self, snapshot_id: str) -> UsageSnapshotResponse | None:
        rows = _run_guarded(
            _public_table(self.table_name).select("*").eq("id", snapshot_id).limit(1), self.table_name
        )
        return UsageSnapshotResponse.model_validate(rows[0]) if rows else None

    def get_snapshot_by_school_date(self, school_id: str, snapshot_date: str) -> UsageSnapshotResponse | None:
        rows = _run_guarded(
            _public_table(self.table_name)
            .select("*")
            .eq("school_id", school_id)
            .eq("snapshot_date", snapshot_date)
            .limit(1),
            self.table_name,
        )
        return UsageSnapshotResponse.model_validate(rows[0]) if rows else None

    def list_snapshots(self, school_id: str, *, limit: int = 30) -> list[UsageSnapshotResponse]:
        rows = _run_guarded(
            _public_table(self.table_name)
            .select("*")
            .eq("school_id", school_id)
            .order("snapshot_date", desc=True)
            .limit(limit),
            self.table_name,
        )
        return [UsageSnapshotResponse.model_validate(row) for row in rows]

    def update_snapshot(self, snapshot_id: str, payload: UsageSnapshotUpdate) -> UsageSnapshotResponse | None:
        rows = _run_guarded(
            _public_table(self.table_name).update(_dump(payload)).eq("id", snapshot_id), self.table_name
        )
        return UsageSnapshotResponse.model_validate(rows[0]) if rows else None

    def delete_snapshot(self, snapshot_id: str) -> None:
        _run_guarded(_public_table(self.table_name).delete().eq("id", snapshot_id), self.table_name)


class PlanChangeRequestRepository:
    table_name = "plan_change_requests"

    def get_request(self, request_id: str) -> dict[str, Any] | None:
        rows = _run_guarded(_public_table(self.table_name).select("*").eq("id", request_id).limit(1), self.table_name)
        return dict(rows[0]) if rows else None

    def list_requests(self, school_id: str | None = None) -> list[dict[str, Any]]:
        query = _public_table(self.table_name).select("*").order("created_at", desc=True)
        if school_id:
            query = query.eq("school_id", school_id)
        return _run_guarded(query, self.table_name)

    def create_request(self, payload: PlanChangeRequestCreate) -> dict[str, Any]:
        rows = _run_guarded(_public_table(self.table_name).insert(_dump(payload)), self.table_name)
        return dict(rows[0]) if rows else {}

    def update_request(self, request_id: str, payload: PlanChangeRequestUpdate) -> dict[str, Any]:
        rows = _run_guarded(_public_table(self.table_name).update(_dump(payload)).eq("id", request_id), self.table_name)
        return dict(rows[0]) if rows else {}
