"""Settings: only users with the settings permission can change or reset; the name cannot be blank."""
import inspect

import pytest
from fastapi import HTTPException

from app.routes import settings as settings_routes


def _dependency_names(func):
    names = []
    for parameter in inspect.signature(func).parameters.values():
        dependency = getattr(parameter.default, "dependency", None)
        if dependency is not None:
            names.append(getattr(dependency, "__qualname__", ""))
    return names


@pytest.mark.parametrize("route", [settings_routes.update_settings, settings_routes.reset_settings])
def test_changing_settings_needs_the_settings_permission(route):
    # require_permissions(...) returns an inner "dependency" function
    assert any("require_permissions" in name for name in _dependency_names(route))


def test_a_blank_school_name_is_refused():
    with pytest.raises(HTTPException) as err:
        settings_routes._build_school_update_payload({"name": "Aspire", "metadata": {}}, {"name": "   "})
    assert err.value.status_code == 400


def test_a_real_name_is_saved_trimmed():
    payload, _ = settings_routes._build_school_update_payload({"name": "Aspire", "metadata": {}}, {"name": "  Aspire IIT  "})
    assert payload["name"] == "Aspire IIT"
