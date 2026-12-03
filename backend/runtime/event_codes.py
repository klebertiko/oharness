"""Closed catalogs for runtime_selected / node_skipped `code` fields.

The UI picks i18n copy from these strings. Free-form CLI/adapter text never
belongs here — keep `reason` short and path-/stderr-free.
"""

from __future__ import annotations

RUNTIME_SELECTED_CODES: frozenset[str] = frozenset({"cli_not_found"})
NODE_SKIPPED_CODES: frozenset[str] = frozenset({"no_matching_condition"})
