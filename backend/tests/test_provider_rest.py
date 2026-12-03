"""Provider plan words, frontend/backend catalog parity, and one setup guide per provider."""
from __future__ import annotations

import re
from pathlib import Path

from adapters.catalog import PROVIDERS, is_custom_provider
from providers.plan import enumerated_plan

ROOT = Path(__file__).resolve().parents[2]
FRONTEND_CATALOG = ROOT / "frontend" / "src" / "components" / "providers" / "catalog.ts"
GUIDES = ROOT / "docs" / "guides" / "providers"


def test_plan_is_an_enumerated_word_and_an_address_is_not() -> None:
    assert enumerated_plan("max") == "Max"
    assert enumerated_plan(" Pro ") == "Pro"
    assert enumerated_plan("canary-person@example.test") is None
    assert enumerated_plan("plus plan") is None
    assert enumerated_plan(None) is None


def test_frontend_catalog_lists_the_backend_providers_with_the_same_credential_kind() -> None:
    text = FRONTEND_CATALOG.read_text(encoding="utf-8")
    kinds = dict(re.findall(r'id: "([\w-]+)"[\s\S]*?kind: "([\w-]+)"', text))
    assert set(kinds) == set(PROVIDERS)
    for provider_id, spec in PROVIDERS.items():
        assert kinds[provider_id] == spec["credential"]["kind"]
    cli = [pid for pid, spec in PROVIDERS.items() if spec["credential"]["kind"] == "cli"]
    assert cli == ["anthropic", "cursor", "openai"]


def test_each_provider_the_screen_creates_has_a_setup_guide() -> None:
    names = {path.stem for path in GUIDES.glob("*.md")}
    # Custom endpoints have no row on the screen, so they have no guide either.
    assert {p for p in PROVIDERS if not is_custom_provider(p)} == names


def test_frontend_and_backend_catalogs_name_the_same_vendor_docs() -> None:
    text = FRONTEND_CATALOG.read_text(encoding="utf-8")
    docs = dict(re.findall(r'id: "([\w-]+)"[\s\S]*?docs: "([^"]*)"', text))
    assert set(docs) == set(PROVIDERS)
    for provider_id, spec in PROVIDERS.items():
        assert docs[provider_id] == spec["docs"], provider_id
