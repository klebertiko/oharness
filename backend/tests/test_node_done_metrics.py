"""#300: optional `node_done` cost / in-out / TTFT extras.

Measured values travel; unmeasured stay absent; subscription never invents
USD; an estimated total never invents an in/out split; a literal 0 ms TTFT
is unmeasured, not a real zero-millisecond first token.
"""
from __future__ import annotations

import pytest

import usage_tracking as ut


def test_measured_split_and_ttft_carry_exact_cost() -> None:
    # claude-sonnet-5 catalog [3, 15]: 1000 in + 2000 out → exact, not blend.
    extras = ut.node_done_metrics(
        tokens=3000,
        tokens_estimated=False,
        model="claude-sonnet-5",
        billing="metered",
        input_tokens=1000,
        output_tokens=2000,
        first_token_ms=240,
    )
    assert extras["input_tokens"] == 1000
    assert extras["output_tokens"] == 2000
    assert extras["first_token_ms"] == 240
    assert extras["billing"] == "metered"
    assert extras["cost_usd"] == pytest.approx((1000 * 3 + 2000 * 15) / 1_000_000)


def test_estimated_total_omits_in_out_split() -> None:
    extras = ut.node_done_metrics(
        tokens=42,
        tokens_estimated=True,
        model="claude-sonnet-5",
        billing="metered",
        input_tokens=10,
        output_tokens=32,
        first_token_ms=180,
    )
    assert "input_tokens" not in extras
    assert "output_tokens" not in extras
    assert extras["first_token_ms"] == 180
    assert extras["cost_usd"] == pytest.approx(42 * 9 / 1_000_000)


def test_absent_fields_stay_absent() -> None:
    extras = ut.node_done_metrics(
        tokens=0,
        tokens_estimated=False,
        model="some-model-not-in-any-catalog",
    )
    assert extras == {}


def test_zero_ttft_is_unmeasured() -> None:
    extras = ut.node_done_metrics(
        tokens=10,
        tokens_estimated=False,
        model="claude-sonnet-5",
        billing="metered",
        first_token_ms=0,
    )
    assert "first_token_ms" not in extras
    assert "cost_usd" in extras


def test_subscription_never_invents_usd() -> None:
    extras = ut.node_done_metrics(
        tokens=5000,
        tokens_estimated=False,
        model="claude-sonnet-5",
        billing="subscription",
        input_tokens=2000,
        output_tokens=3000,
        first_token_ms=90,
    )
    assert extras["billing"] == "subscription"
    assert extras["input_tokens"] == 2000
    assert extras["output_tokens"] == 3000
    assert extras["first_token_ms"] == 90
    assert "cost_usd" not in extras


def test_local_none_billing_is_free_zero() -> None:
    extras = ut.node_done_metrics(
        tokens=100,
        tokens_estimated=False,
        model="llama3",
        billing="none",
        residence="local",
        input_tokens=40,
        output_tokens=60,
    )
    assert extras["cost_usd"] == 0.0
    assert extras["billing"] == "none"
    assert extras["input_tokens"] == 40


def test_compute_cost_parts_prefers_split_over_blend() -> None:
    cost, blended = ut.compute_cost_parts(
        tokens_total=3000,
        model="claude-sonnet-5",
        input_tokens=1000,
        output_tokens=2000,
    )
    assert blended == pytest.approx(9.0)
    assert cost == pytest.approx((1000 * 3 + 2000 * 15) / 1_000_000)
