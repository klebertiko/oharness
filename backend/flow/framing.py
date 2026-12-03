"""Layer B task framing: meta, ready criterion, feedback channel (ADR 0066 S4).

Only text. Call sites put a dict in `AdapterConfig.extra["flow"]`; FlowAdapter
appends this after layer A when FLOW_LAYERS includes B and meta is present.
"""
from __future__ import annotations

from typing import Any, Mapping

FRAMING_VERSION = "B.1"
FRAMING_MARKER = f"[flow-framing:{FRAMING_VERSION}]"
META_MAX_CHARS = 500

# Names the feedback channel already present in the run (tools + Gates).
FEEDBACK_CHANNEL = (
    "Feedback channel: act, observe the result that returns to you "
    "(tool output and Gate checks), then adjust."
)


def _clip_meta(raw: str) -> str:
    text = " ".join(str(raw).split())
    if len(text) <= META_MAX_CHARS:
        return text
    return text[:META_MAX_CHARS]


def build_flow_extra(
    *,
    meta: str | None,
    ready: str | None = None,
    feedback: str | None = None,
) -> dict[str, str] | None:
    """Shape for `config.extra["flow"]`. None when there is no usable meta."""
    if meta is None:
        return None
    clipped = _clip_meta(meta)
    if not clipped:
        return None
    out: dict[str, str] = {
        "meta": clipped,
        "feedback": (feedback or FEEDBACK_CHANNEL).strip() or FEEDBACK_CHANNEL,
    }
    if ready is not None and str(ready).strip():
        out["ready"] = " ".join(str(ready).split())
    return out


def summarize_gates(nodes: list[dict]) -> str | None:
    """One-line ready criterion from Gate nodes in the harness, or None."""
    labels: list[str] = []
    for node in nodes:
        if node.get("type") != "gate":
            continue
        data = node.get("data") or {}
        label = str(data.get("label") or node.get("id") or "").strip()
        if label:
            labels.append(label)
    if not labels:
        return None
    return "Ready when these Gates pass: " + ", ".join(labels)


def framing_suffix(flow: Mapping[str, Any] | None) -> str:
    """Layer B text, or empty when meta is missing."""
    if not flow:
        return ""
    meta = _clip_meta(str(flow.get("meta") or ""))
    if not meta:
        return ""
    ready = str(flow.get("ready") or "").strip()
    feedback = str(flow.get("feedback") or FEEDBACK_CHANNEL).strip() or FEEDBACK_CHANNEL
    parts = [
        f"{FRAMING_MARKER} Task framing.",
        f"Goal: {meta}",
    ]
    if ready:
        parts.append(f"Done when: {ready}")
    parts.append(feedback)
    parts.append(
        "This names the task; it does not change which steps, checks, "
        "permissions or tools you must follow."
    )
    return " ".join(parts)


def attach_flow_extra(extra: dict, flow: dict[str, str] | None) -> dict:
    """Return a shallow copy of `extra` with `flow` set when present."""
    if not flow:
        return dict(extra)
    merged = dict(extra)
    merged["flow"] = flow
    return merged
