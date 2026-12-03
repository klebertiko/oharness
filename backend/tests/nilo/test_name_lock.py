"""The name Nilo is fixed: no route or field renames it, and its line follows the rules."""
from __future__ import annotations

import re

from main import app
from nilo.name_lock import FIXED_IDENTITY_LINE
from nilo.voice import nilo_system_prompt

# Route or field. Descriptions are prose and are not names.
_NAME_FIELD = re.compile(
    r"(assistant|nilo|bot|agent)[_-]?(name|display_?name|persona|nickname)|rename",
    re.IGNORECASE,
)

def _openapi_names(spec: dict) -> list[str]:
    found: list[str] = []

    def walk(node: object) -> None:
        if isinstance(node, dict):
            props = node.get("properties")
            if isinstance(props, dict):
                found.extend(str(key) for key in props)
            required = node.get("required")
            if isinstance(required, list):
                found.extend(str(item) for item in required)
            params = node.get("parameters")
            if isinstance(params, list):
                for param in params:
                    if isinstance(param, dict) and isinstance(param.get("name"), str):
                        found.append(param["name"])
            operation_id = node.get("operationId")
            if isinstance(operation_id, str):
                found.append(operation_id)
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    for path in spec.get("paths", {}):
        found.append(path)
    walk(spec.get("paths", {}))
    walk(spec.get("components", {}))
    return found

def test_openapi_has_no_rename_route_or_field() -> None:
    hits = [name for name in _openapi_names(app.openapi()) if _NAME_FIELD.search(name)]
    assert hits == []

def test_fixed_identity_follows_user_rules() -> None:
    rule = "Always answer in pt-BR."
    prompt = nilo_system_prompt(None, rule, "")
    assert FIXED_IDENTITY_LINE in prompt
    assert prompt.index(rule) < prompt.index(FIXED_IDENTITY_LINE)
    bare = nilo_system_prompt(None, "", "")
    assert FIXED_IDENTITY_LINE in bare

