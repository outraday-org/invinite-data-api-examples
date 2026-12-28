#!/usr/bin/env python3
"""Offline deterministic portfolio risk-budget and stress-loss checker.

Evaluates a proposed portfolio entry or addition against configurable
single-position weight, manual risk-tag exposure, and deterministic
portfolio stress-loss limits. Uses Python 3 standard library only.

Synthetic demonstrations only — never executes trades or processes real
private holdings.
"""
from __future__ import annotations

import argparse
from decimal import Decimal, ROUND_DOWN
import json
import math
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
from typing import Any

SCHEMA_VERSION = 1
NAV_EPSILON = 1e-12
BINDING_TOLERANCE = 1e-9
CURRENCY_RE = re.compile(r"^[A-Z]{3}$", re.ASCII)

TOP_LEVEL_KEYS = frozenset(
    {
        "schema_version",
        "synthetic",
        "currency",
        "nav",
        "scenarios",
        "limits",
        "positions",
        "candidate",
    }
)
LIMITS_REQUIRED_KEYS = frozenset(
    {
        "max_position_weight",
        "max_tag_exposure",
        "max_portfolio_stress_loss",
    }
)
LIMITS_ALLOWED_KEYS = LIMITS_REQUIRED_KEYS | frozenset({"tag_limits"})
POSITION_KEYS = frozenset(
    {
        "id",
        "symbol",
        "name",
        "market_value",
        "risk_tags",
        "scenario_losses",
    }
)
CANDIDATE_KEYS = frozenset(
    {
        "id",
        "symbol",
        "name",
        "action",
        "buy_amount",
        "risk_tags",
        "scenario_losses",
    }
)


class _NonFiniteResultError(Exception):
    """Raised when an arithmetic step produces a non-finite float."""


class StrictJsonError(ValueError):
    """Raised when input JSON is malformed or contains duplicate/non-standard tokens."""


class OutputSafetyError(OSError):
    """Raised when report output preflight, staging, or atomic replacement fails."""

    def __init__(self, message: str, partial_replaced: list[str] | None = None) -> None:
        super().__init__(message)
        self.safe_message = message
        self.partial_replaced = partial_replaced or []


def _is_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _finite(value: float) -> float:
    if not math.isfinite(value):
        raise _NonFiniteResultError("non-finite calculation result")
    return value


def _unknown_report(reasons: list[str]) -> dict[str, Any]:
    return {
        "schema_version": SCHEMA_VERSION,
        "synthetic": None,
        "currency": None,
        "nav": None,
        "status": "unknown",
        "candidate": None,
        "limits": None,
        "before": None,
        "after": None,
        "max_allowed_buy": None,
        "max_allowed_buy_pct": None,
        "binding_constraints": [],
        "reasons": reasons,
    }


def _check_object_keys(
    obj: dict[str, Any],
    required: frozenset[str],
    allowed: frozenset[str],
    path: str,
    reasons: list[str],
) -> None:
    missing = sorted(required - obj.keys())
    unknown = sorted(set(obj.keys()) - allowed)
    for key in missing:
        reasons.append(f"missing_field: {path}.{key}" if path else f"missing_field: {key}")
    if unknown:
        reasons.append(f"unknown_field: {path}" if path else "unknown_field: root")


def _validate_nonblank_str(
    value: Any, path: str, reasons: list[str], *, uppercase: bool = False
) -> str | None:
    if not isinstance(value, str):
        reasons.append(f"invalid_type: {path} must be a nonblank string")
        return None
    trimmed = value.strip()
    if not trimmed:
        reasons.append(f"blank_string: {path} must be nonblank")
        return None
    return trimmed.upper() if uppercase else trimmed


def _validate_unique_str_list(
    value: Any, path: str, reasons: list[str], *, non_empty: bool = False
) -> list[str] | None:
    if not isinstance(value, list):
        reasons.append(f"invalid_type: {path} must be a list")
        return None
    if non_empty and len(value) == 0:
        reasons.append(f"empty_list: {path} must be non-empty")
        return None
    result: list[str] = []
    seen: set[str] = set()
    ok = True
    for idx, item in enumerate(value):
        norm = _validate_nonblank_str(item, f"{path}[{idx}]", reasons)
        if norm is None:
            ok = False
            continue
        if norm in seen:
            reasons.append(f"duplicate_entry: {path}[{idx}]")
            ok = False
            continue
        seen.add(norm)
        result.append(norm)
    return result if ok else None


def _validate_fraction(
    value: Any,
    path: str,
    reasons: list[str],
    *,
    allow_zero: bool = False,
) -> float | None:
    if not _is_number(value):
        reasons.append(f"invalid_number: {path} must be a finite number")
        return None
    num = float(value)
    if allow_zero:
        if num < 0.0 or num > 1.0:
            reasons.append(f"out_of_range: {path} must be in [0, 1]")
            return None
    else:
        if num <= 0.0 or num > 1.0:
            reasons.append(f"out_of_range: {path} must be in (0, 1]")
            return None
    return num


def _validate_scenario_losses(
    value: Any,
    scenarios: list[str] | None,
    path: str,
    reasons: list[str],
) -> dict[str, float] | None:
    if not isinstance(value, dict):
        reasons.append(f"invalid_type: {path} must be an object")
        return None
    normalized: dict[str, float] = {}
    ok = True
    for raw_key, raw_val in value.items():
        if not isinstance(raw_key, str) or not raw_key.strip():
            reasons.append(f"invalid_key: {path} contains blank or non-string scenario key")
            ok = False
            continue
        key = raw_key.strip()
        if key in normalized:
            reasons.append(f"duplicate_normalized_key: {path}")
            ok = False
            continue
        loss = _validate_fraction(raw_val, f"{path}.<scenario>", reasons, allow_zero=True)
        if loss is None:
            ok = False
            continue
        normalized[key] = loss
    if scenarios is not None:
        expected = set(scenarios)
        actual = set(normalized.keys())
        if expected - actual:
            reasons.append(f"missing_scenario_loss: {path}")
            ok = False
        if actual - expected:
            reasons.append(f"extra_scenario_loss: {path}")
            ok = False
    return normalized if ok else None


def evaluate_risk_budget(payload: Any) -> dict[str, Any]:
    """Validate payload and evaluate deterministic before/after risk metrics.

    Fails closed to status ``"unknown"`` on any schema violation, missing or
    invalid scenario data, conflicting ``add`` metadata, or non-finite result.
    Never includes rejected private payload values in diagnostics.
    """
    reasons: list[str] = []

    if not isinstance(payload, dict):
        return _unknown_report(["invalid_type: root must be a JSON object"])

    _check_object_keys(payload, TOP_LEVEL_KEYS, TOP_LEVEL_KEYS, "", reasons)

    raw_sv = payload.get("schema_version")
    if isinstance(raw_sv, bool) or not isinstance(raw_sv, int) or raw_sv != SCHEMA_VERSION:
        reasons.append("invalid_schema_version: schema_version must be integer 1")

    if payload.get("synthetic") is not True:
        reasons.append("invalid_synthetic: synthetic must be boolean true")

    currency = _validate_nonblank_str(payload.get("currency"), "currency", reasons)
    if currency is not None and not CURRENCY_RE.fullmatch(currency):
        reasons.append("invalid_currency: currency must match ASCII [A-Z]{3}")
        currency = None

    raw_nav = payload.get("nav")
    nav: float | None = None
    if not _is_number(raw_nav) or float(raw_nav) <= 0.0:
        reasons.append("invalid_nav: nav must be a finite number > 0")
    else:
        nav = float(raw_nav)

    scenarios = _validate_unique_str_list(
        payload.get("scenarios"), "scenarios", reasons, non_empty=True
    )

    # Validate limits
    raw_limits = payload.get("limits")
    max_pos_weight: float | None = None
    max_tag_exposure: float | None = None
    max_stress_loss: float | None = None
    tag_limits: dict[str, float] = {}

    if not isinstance(raw_limits, dict):
        reasons.append("invalid_type: limits must be an object")
    else:
        _check_object_keys(
            raw_limits, LIMITS_REQUIRED_KEYS, LIMITS_ALLOWED_KEYS, "limits", reasons
        )
        max_pos_weight = _validate_fraction(
            raw_limits.get("max_position_weight"), "limits.max_position_weight", reasons
        )
        max_tag_exposure = _validate_fraction(
            raw_limits.get("max_tag_exposure"), "limits.max_tag_exposure", reasons
        )
        max_stress_loss = _validate_fraction(
            raw_limits.get("max_portfolio_stress_loss"),
            "limits.max_portfolio_stress_loss",
            reasons,
        )
        if "tag_limits" in raw_limits:
            raw_tag_limits = raw_limits["tag_limits"]
            if not isinstance(raw_tag_limits, dict):
                reasons.append("invalid_type: limits.tag_limits must be an object")
            else:
                for raw_tag, raw_lim in raw_tag_limits.items():
                    if not isinstance(raw_tag, str) or not raw_tag.strip():
                        reasons.append("invalid_key: limits.tag_limits contains blank key")
                        continue
                    norm_tag = raw_tag.strip()
                    if norm_tag in tag_limits:
                        reasons.append("duplicate_normalized_key: limits.tag_limits")
                        continue
                    lim_val = _validate_fraction(
                        raw_lim, "limits.tag_limits.<tag>", reasons
                    )
                    if lim_val is not None:
                        tag_limits[norm_tag] = lim_val

    # Validate positions
    raw_positions = payload.get("positions")
    parsed_positions: list[dict[str, Any]] = []
    pos_by_id: dict[str, dict[str, Any]] = {}
    pos_by_symbol: dict[str, dict[str, Any]] = {}

    if not isinstance(raw_positions, list):
        reasons.append("invalid_type: positions must be a list")
    else:
        for idx, raw_pos in enumerate(raw_positions):
            p_path = f"positions[{idx}]"
            if not isinstance(raw_pos, dict):
                reasons.append(f"invalid_type: {p_path} must be an object")
                continue
            _check_object_keys(raw_pos, POSITION_KEYS, POSITION_KEYS, p_path, reasons)
            pos_id = _validate_nonblank_str(raw_pos.get("id"), f"{p_path}.id", reasons)
            pos_symbol = _validate_nonblank_str(
                raw_pos.get("symbol"), f"{p_path}.symbol", reasons, uppercase=True
            )
            pos_name = _validate_nonblank_str(
                raw_pos.get("name"), f"{p_path}.name", reasons
            )
            raw_mv = raw_pos.get("market_value")
            mv: float | None = None
            if not _is_number(raw_mv) or float(raw_mv) < 0.0:
                reasons.append(
                    f"invalid_number: {p_path}.market_value must be a finite number >= 0"
                )
            else:
                mv = float(raw_mv)
            pos_tags = _validate_unique_str_list(
                raw_pos.get("risk_tags"), f"{p_path}.risk_tags", reasons
            )
            pos_losses = _validate_scenario_losses(
                raw_pos.get("scenario_losses"),
                scenarios,
                f"{p_path}.scenario_losses",
                reasons,
            )
            if pos_id is not None:
                if pos_id in pos_by_id:
                    reasons.append(f"duplicate_id: {p_path}.id")
                else:
                    pos_by_id[pos_id] = {}
            if pos_symbol is not None:
                if pos_symbol in pos_by_symbol:
                    reasons.append(f"duplicate_symbol: {p_path}.symbol")
                else:
                    pos_by_symbol[pos_symbol] = {}

            if (
                pos_id is not None
                and pos_symbol is not None
                and pos_name is not None
                and mv is not None
                and pos_tags is not None
                and pos_losses is not None
            ):
                pos_record = {
                    "id": pos_id,
                    "symbol": pos_symbol,
                    "name": pos_name,
                    "market_value": mv,
                    "risk_tags": pos_tags,
                    "scenario_losses": pos_losses,
                }
                parsed_positions.append(pos_record)
                pos_by_id[pos_id] = pos_record
                pos_by_symbol[pos_symbol] = pos_record

    # Validate candidate
    raw_cand = payload.get("candidate")
    cand_record: dict[str, Any] | None = None
    if not isinstance(raw_cand, dict):
        reasons.append("invalid_type: candidate must be an object")
    else:
        _check_object_keys(raw_cand, CANDIDATE_KEYS, CANDIDATE_KEYS, "candidate", reasons)
        cand_id = _validate_nonblank_str(raw_cand.get("id"), "candidate.id", reasons)
        cand_symbol = _validate_nonblank_str(
            raw_cand.get("symbol"), "candidate.symbol", reasons, uppercase=True
        )
        cand_name = _validate_nonblank_str(raw_cand.get("name"), "candidate.name", reasons)
        cand_action = _validate_nonblank_str(
            raw_cand.get("action"), "candidate.action", reasons
        )
        if cand_action is not None and cand_action not in ("entry", "add"):
            reasons.append("invalid_action: candidate.action must be 'entry' or 'add'")
            cand_action = None
        raw_buy = raw_cand.get("buy_amount")
        buy_amount: float | None = None
        if not _is_number(raw_buy) or float(raw_buy) <= 0.0:
            reasons.append("invalid_number: candidate.buy_amount must be a finite number > 0")
        else:
            buy_amount = float(raw_buy)
        cand_tags = _validate_unique_str_list(
            raw_cand.get("risk_tags"), "candidate.risk_tags", reasons
        )
        cand_losses = _validate_scenario_losses(
            raw_cand.get("scenario_losses"),
            scenarios,
            "candidate.scenario_losses",
            reasons,
        )
        if (
            cand_id is not None
            and cand_symbol is not None
            and cand_name is not None
            and cand_action is not None
            and buy_amount is not None
            and cand_tags is not None
            and cand_losses is not None
        ):
            cand_record = {
                "id": cand_id,
                "symbol": cand_symbol,
                "name": cand_name,
                "action": cand_action,
                "buy_amount": buy_amount,
                "risk_tags": cand_tags,
                "scenario_losses": cand_losses,
            }

    # Cross-check candidate against positions only when structural fields parsed
    existing_match: dict[str, Any] | None = None
    if cand_record is not None and isinstance(raw_positions, list):
        cid = cand_record["id"]
        csym = cand_record["symbol"]
        if cand_record["action"] == "entry":
            if cid in pos_by_id:
                reasons.append("entry_collision: candidate.id already exists in positions")
            if csym in pos_by_symbol:
                reasons.append(
                    "entry_collision: candidate.symbol already exists in positions"
                )
        else:  # add
            by_id = pos_by_id.get(cid)
            by_sym = pos_by_symbol.get(csym)
            if not by_id or not by_sym or by_id is not by_sym:
                reasons.append(
                    "add_target_missing: candidate id and symbol must match an existing position"
                )
            else:
                existing_match = by_id
                if set(cand_record["risk_tags"]) != set(existing_match["risk_tags"]):
                    reasons.append(
                        "add_conflict: candidate.risk_tags conflicts with existing position"
                    )
                if scenarios is not None and any(
                    cand_record["scenario_losses"][s]
                    != existing_match["scenario_losses"][s]
                    for s in scenarios
                ):
                    reasons.append(
                        "add_conflict: candidate.scenario_losses conflicts with existing position"
                    )

    if reasons:
        # Deduplicate while preserving order
        unique_reasons = list(dict.fromkeys(reasons))
        return _unknown_report(unique_reasons)

    assert currency is not None
    assert nav is not None
    assert scenarios is not None
    assert max_pos_weight is not None
    assert max_tag_exposure is not None
    assert max_stress_loss is not None
    assert cand_record is not None

    try:
        return _compute_metrics(
            currency=currency,
            nav=nav,
            scenarios=scenarios,
            max_pos_weight=max_pos_weight,
            max_tag_exposure=max_tag_exposure,
            tag_limits=tag_limits,
            max_stress_loss=max_stress_loss,
            positions=parsed_positions,
            candidate=cand_record,
            existing_match=existing_match,
        )
    except _NonFiniteResultError:
        return _unknown_report(
            ["non_finite_result: numeric calculation overflowed finite bounds"]
        )


def _compute_metrics(
    *,
    currency: str,
    nav: float,
    scenarios: list[str],
    max_pos_weight: float,
    max_tag_exposure: float,
    tag_limits: dict[str, float],
    max_stress_loss: float,
    positions: list[dict[str, Any]],
    candidate: dict[str, Any],
    existing_match: dict[str, Any] | None,
) -> dict[str, Any]:
    buy_amount = candidate["buy_amount"]
    cand_tags_set = set(candidate["risk_tags"])

    # 1. Position weight (candidate)
    before_cand_value = existing_match["market_value"] if existing_match is not None else 0.0
    after_cand_value = _finite(before_cand_value + buy_amount)
    before_cand_weight = _finite(before_cand_value / nav)
    after_cand_weight = _finite(after_cand_value / nav)

    # 2. All tags across positions, candidate, and tag_limits
    all_tags = sorted(
        {t for p in positions for t in p["risk_tags"]}
        | cand_tags_set
        | set(tag_limits.keys())
    )
    before_tags: dict[str, dict[str, float]] = {}
    after_tags: dict[str, dict[str, float]] = {}
    for tag in all_tags:
        eff_limit = tag_limits.get(tag, max_tag_exposure)
        b_val = 0.0
        for p in positions:
            if tag in p["risk_tags"]:
                b_val = _finite(b_val + p["market_value"])
        a_val = _finite(b_val + (buy_amount if tag in cand_tags_set else 0.0))
        b_wt = _finite(b_val / nav)
        a_wt = _finite(a_val / nav)
        before_tags[tag] = {"value": b_val, "weight": b_wt, "limit": eff_limit}
        after_tags[tag] = {"value": a_val, "weight": a_wt, "limit": eff_limit}

    # 3. Portfolio stress losses
    before_scenarios: dict[str, dict[str, float]] = {}
    after_scenarios: dict[str, dict[str, float]] = {}
    for scen in scenarios:
        b_loss = 0.0
        for p in positions:
            term = _finite(p["market_value"] * p["scenario_losses"][scen])
            b_loss = _finite(b_loss + term)
        cand_term = _finite(buy_amount * candidate["scenario_losses"][scen])
        a_loss = _finite(b_loss + cand_term)
        b_pct = _finite(b_loss / nav)
        a_pct = _finite(a_loss / nav)
        before_scenarios[scen] = {
            "loss_amount": b_loss,
            "loss_pct": b_pct,
            "limit": max_stress_loss,
        }
        after_scenarios[scen] = {
            "loss_amount": a_loss,
            "loss_pct": a_pct,
            "limit": max_stress_loss,
        }

    # 4. Pre-existing breaches across entire portfolio
    pre_existing_breaches: list[str] = []
    breach_reasons: list[str] = []

    for p in positions:
        p_wt = _finite(p["market_value"] / nav)
        if p_wt > max_pos_weight + NAV_EPSILON:
            constraint = f"position:{p['id']}"
            pre_existing_breaches.append(constraint)
            breach_reasons.append(f"pre_existing_position_breach: {constraint}")

    for tag in all_tags:
        entry = before_tags[tag]
        if entry["weight"] > entry["limit"] + NAV_EPSILON:
            constraint = f"tag:{tag}"
            pre_existing_breaches.append(constraint)
            breach_reasons.append(f"pre_existing_tag_breach: {constraint}")

    for scen in scenarios:
        entry = before_scenarios[scen]
        if entry["loss_pct"] > max_stress_loss + NAV_EPSILON:
            constraint = f"scenario:{scen}"
            pre_existing_breaches.append(constraint)
            breach_reasons.append(f"pre_existing_scenario_breach: {constraint}")

    # 5. Post-trade breach checks
    post_breaches: list[str] = []
    if after_cand_weight > max_pos_weight + NAV_EPSILON:
        post_breaches.append("position_weight")
        breach_reasons.append("position_weight_exceeded: position_weight")

    for tag in sorted(cand_tags_set):
        entry = after_tags[tag]
        if entry["weight"] > entry["limit"] + NAV_EPSILON:
            constraint = f"tag:{tag}"
            post_breaches.append(constraint)
            breach_reasons.append(f"tag_exposure_exceeded: {constraint}")

    for scen in scenarios:
        entry = after_scenarios[scen]
        if entry["loss_pct"] > max_stress_loss + NAV_EPSILON:
            constraint = f"scenario:{scen}"
            post_breaches.append(constraint)
            breach_reasons.append(f"stress_loss_exceeded: {constraint}")

    # 6. Maximum allowed buy & binding constraints
    if pre_existing_breaches:
        max_allowed_buy = 0.0
        max_allowed_buy_pct = 0.0
        binding_constraints = sorted(set(pre_existing_breaches))
    else:
        headrooms: dict[str, float] = {}

        pos_rem = _finite(_finite(max_pos_weight * nav) - before_cand_value)
        headrooms["position_weight"] = max(0.0, pos_rem)

        for tag in sorted(cand_tags_set):
            eff_limit = tag_limits.get(tag, max_tag_exposure)
            tag_rem = _finite(_finite(eff_limit * nav) - before_tags[tag]["value"])
            headrooms[f"tag:{tag}"] = max(0.0, tag_rem)

        stress_budget = _finite(max_stress_loss * nav)
        for scen in scenarios:
            scen_rem = _finite(stress_budget - before_scenarios[scen]["loss_amount"])
            scen_rem = max(0.0, scen_rem)
            cand_loss = candidate["scenario_losses"][scen]
            if cand_loss == 0.0:
                # Unbounded for this scenario; do not divide by zero
                continue
            headrooms[f"scenario:{scen}"] = _finite(scen_rem / cand_loss)

        max_allowed_buy = min(headrooms.values())
        max_allowed_buy_pct = _finite(max_allowed_buy / nav)
        binding_constraints = sorted(
            name
            for name, headroom in headrooms.items()
            if abs(headroom - max_allowed_buy) <= BINDING_TOLERANCE
        )

    status = "block" if (pre_existing_breaches or post_breaches) else "pass"

    return {
        "schema_version": SCHEMA_VERSION,
        "synthetic": True,
        "currency": currency,
        "nav": nav,
        "status": status,
        "candidate": {
            "id": candidate["id"],
            "symbol": candidate["symbol"],
            "name": candidate["name"],
            "action": candidate["action"],
            "buy_amount": buy_amount,
            "risk_tags": list(candidate["risk_tags"]),
        },
        "limits": {
            "max_position_weight": max_pos_weight,
            "max_tag_exposure": max_tag_exposure,
            "tag_limits": dict(sorted(tag_limits.items())),
            "max_portfolio_stress_loss": max_stress_loss,
        },
        "before": {
            "candidate_value": before_cand_value,
            "candidate_weight": before_cand_weight,
            "tags": before_tags,
            "scenarios": before_scenarios,
        },
        "after": {
            "candidate_value": after_cand_value,
            "candidate_weight": after_cand_weight,
            "tags": after_tags,
            "scenarios": after_scenarios,
        },
        "max_allowed_buy": max_allowed_buy,
        "max_allowed_buy_pct": max_allowed_buy_pct,
        "binding_constraints": binding_constraints,
        "reasons": list(dict.fromkeys(breach_reasons)),
    }


def _escape_md(text: str) -> str:
    """Escape untrusted text for safe Markdown table and inline rendering."""
    cleaned = text.replace("\r\n", " ").replace("\r", " ").replace("\n", " ").replace("\t", " ")
    for ch in ("\\", "`", "|", "<", ">", "[", "]", "*", "_", "#"):
        cleaned = cleaned.replace(ch, f"\\{ch}")
    return cleaned


def _md_code(text: str) -> str:
    """Wrap untrusted text in a safe CommonMark inline code span."""
    cleaned = text.replace("\r\n", " ").replace("\r", " ").replace("\n", " ").replace("\t", " ")
    cleaned = cleaned.replace("|", "\\|")
    max_ticks = 0
    cur = 0
    for ch in cleaned:
        if ch == "`":
            cur += 1
            if cur > max_ticks:
                max_ticks = cur
        else:
            cur = 0
    fence = "`" * (max_ticks + 1)
    pad = " " if (cleaned.startswith("`") or cleaned.endswith("`")) else ""
    return f"{fence}{pad}{cleaned}{pad}{fence}"


def _format_amount(value: float, currency: str, *, floor_down: bool = False) -> str:
    if floor_down:
        dec = Decimal.from_float(value).quantize(Decimal("0.01"), rounding=ROUND_DOWN)
        return f"{currency} {dec:,.2f}"
    return f"{currency} {value:,.2f}"


def _format_pct(fraction: float, *, floor_down: bool = False) -> str:
    if floor_down:
        dec = (Decimal.from_float(fraction) * Decimal("100")).quantize(
            Decimal("0.01"), rounding=ROUND_DOWN
        )
        return f"{dec:.2f}%"
    return f"{fraction * 100.0:.2f}%"


def render_markdown(report: dict[str, Any]) -> str:
    """Render an evaluation report as a deterministic Markdown summary."""
    status = str(report.get("status", "unknown"))
    lines: list[str] = [
        "# Portfolio Risk-Budget Stress Check",
        "",
        f"- **Status:** {_md_code(status)}",
    ]

    if status == "unknown" or report.get("before") is None or report.get("after") is None:
        lines.append("- **Max Allowed Buy:** `null` (evaluation blocked by invalid or incomplete input)")
        lines.append("")
        lines.append("## Reasons")
        lines.append("")
        reasons = report.get("reasons") or []
        if reasons:
            for reason in reasons:
                lines.append(f"- {_md_code(str(reason))}")
        else:
            lines.append("- `unknown_error`")
        lines.append("")
        lines.append(
            "> Synthetic risk ceiling check only — not a cash, leverage, position-count, "
            "or trade-execution approval."
        )
        return "\n".join(lines) + "\n"

    currency = str(report["currency"])
    nav = float(report["nav"])
    cand = report["candidate"]
    limits = report["limits"]
    before = report["before"]
    after = report["after"]
    max_buy = float(report["max_allowed_buy"])
    max_buy_pct = float(report["max_allowed_buy_pct"])
    bindings = report.get("binding_constraints") or []
    reasons = report.get("reasons") or []

    lines.extend(
        [
            f"- **Synthetic Fixture:** `true`",
            f"- **Portfolio NAV:** {_format_amount(nav, currency)}",
            (
                f"- **Candidate:** {_escape_md(cand['name'])} "
                f"({_md_code(cand['symbol'])}, {_md_code(cand['id'])})"
            ),
            (
                f"- **Proposed Action:** {_md_code(cand['action'])} "
                f"{_format_amount(float(cand['buy_amount']), currency)} "
                f"({_format_pct(float(cand['buy_amount']) / nav)} of NAV)"
            ),
            (
                f"- **Max Allowed Buy (floored):** "
                f"{_format_amount(max_buy, currency, floor_down=True)} "
                f"({_format_pct(max_buy_pct, floor_down=True)} of NAV)"
            ),
            (
                "- **Binding Constraint(s):** "
                + (", ".join(_md_code(b) for b in bindings) if bindings else "none")
            ),
            "",
            "## Position Weight",
            "",
            "| Metric | Before | After | Limit |",
            "| --- | ---: | ---: | ---: |",
            (
                f"| {_escape_md(cand['symbol'])} Value | "
                f"{_format_amount(float(before['candidate_value']), currency)} | "
                f"{_format_amount(float(after['candidate_value']), currency)} | "
                f"{_format_amount(float(limits['max_position_weight']) * nav, currency)} |"
            ),
            (
                f"| {_escape_md(cand['symbol'])} Weight | "
                f"{_format_pct(float(before['candidate_weight']))} | "
                f"{_format_pct(float(after['candidate_weight']))} | "
                f"{_format_pct(float(limits['max_position_weight']))} |"
            ),
            "",
            "## Manual Risk-Tag Exposure",
            "",
            "| Risk Tag | Before | After | Limit |",
            "| --- | ---: | ---: | ---: |",
        ]
    )

    if before["tags"]:
        for tag in sorted(before["tags"].keys()):
            b = before["tags"][tag]
            a = after["tags"][tag]
            lines.append(
                f"| {_escape_md(tag)} | "
                f"{_format_amount(float(b['value']), currency)} ({_format_pct(float(b['weight']))}) | "
                f"{_format_amount(float(a['value']), currency)} ({_format_pct(float(a['weight']))}) | "
                f"{_format_pct(float(b['limit']))} |"
            )
    else:
        lines.append("| (none) | — | — | — |")

    lines.extend(
        [
            "",
            "## Portfolio Stress Loss",
            "",
            "| Scenario | Before | After | Limit |",
            "| --- | ---: | ---: | ---: |",
        ]
    )

    for scen in before["scenarios"].keys():
        b = before["scenarios"][scen]
        a = after["scenarios"][scen]
        lim = float(b["limit"])
        lines.append(
            f"| {_escape_md(scen)} | "
            f"{_format_amount(float(b['loss_amount']), currency)} ({_format_pct(float(b['loss_pct']))}) | "
            f"{_format_amount(float(a['loss_amount']), currency)} ({_format_pct(float(a['loss_pct']))}) | "
            f"{_format_amount(lim * nav, currency)} ({_format_pct(lim)}) |"
        )

    if reasons:
        lines.extend(["", "## Reasons", ""])
        for reason in reasons:
            lines.append(f"- {_md_code(str(reason))}")

    lines.extend(
        [
            "",
            "> Synthetic deterministic risk ceiling only — not a cash, leverage, "
            "position-count, or trade-execution check. Re-evaluate any resized buy.",
        ]
    )
    return "\n".join(lines) + "\n"


def load_json_strict(raw_text: str) -> Any:
    """Parse JSON strictly, rejecting duplicate object keys and NaN/Infinity tokens."""

    def _no_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        obj: dict[str, Any] = {}
        for key, val in pairs:
            if key in obj:
                raise StrictJsonError("duplicate JSON key")
            obj[key] = val
        return obj

    def _reject_constant(_token: str) -> Any:
        raise StrictJsonError("non-standard JSON numeric constant")

    try:
        return json.loads(
            raw_text,
            object_pairs_hook=_no_duplicate_keys,
            parse_constant=_reject_constant,
        )
    except StrictJsonError:
        raise
    except json.JSONDecodeError as exc:
        raise StrictJsonError("malformed JSON syntax") from exc


def _read_input_json(input_path: Path) -> Any:
    try:
        raw_bytes = input_path.read_bytes()
    except OSError as exc:
        raise StrictJsonError("unable to read input file") from exc
    try:
        raw_text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise StrictJsonError("input file is not valid UTF-8") from exc
    return load_json_strict(raw_text)


def _preflight_destinations(
    input_path: Path,
    out_dir: Path,
    destinations: list[tuple[str, Path, bytes]],
) -> None:
    if out_dir.is_symlink():
        raise OutputSafetyError("output directory must not be a symlink")
    if out_dir.exists() and not out_dir.is_dir():
        raise OutputSafetyError("output directory path is not a directory")

    try:
        out_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise OutputSafetyError("unable to create output directory") from exc

    resolved_input = os.path.normcase(os.path.realpath(input_path))
    seen_targets: set[str] = set()

    for _label, dest, _data in destinations:
        resolved_dest = os.path.normcase(os.path.realpath(dest))
        if resolved_dest in seen_targets:
            raise OutputSafetyError("duplicate output destination detected")
        seen_targets.add(resolved_dest)

        if resolved_dest == resolved_input:
            raise OutputSafetyError("output destination aliases input file")

        try:
            st = os.lstat(dest)
        except FileNotFoundError:
            st = None
        except OSError as exc:
            raise OutputSafetyError("unable to inspect output destination") from exc

        if st is not None:
            if stat.S_ISLNK(st.st_mode):
                raise OutputSafetyError("output destination must not be a symlink")
            if not stat.S_ISREG(st.st_mode):
                raise OutputSafetyError("output destination must be a regular file")
            try:
                if input_path.exists() and os.path.samefile(input_path, dest):
                    raise OutputSafetyError("output destination aliases input file")
            except OSError:
                pass


def write_reports_atomic(
    input_path: Path,
    out_dir: Path,
    report_json_text: str,
    report_md_text: str,
) -> None:
    """Preflight, stage in private sibling files, and atomically replace both reports."""
    destinations: list[tuple[str, Path, bytes]] = [
        (
            "risk-budget-report.json",
            out_dir / "risk-budget-report.json",
            report_json_text.encode("utf-8"),
        ),
        (
            "risk-budget-report.md",
            out_dir / "risk-budget-report.md",
            report_md_text.encode("utf-8"),
        ),
    ]
    _preflight_destinations(input_path, out_dir, destinations)

    staged: list[tuple[str, Path, Path]] = []
    try:
        for label, dest, payload_bytes in destinations:
            try:
                fd, tmp_name = tempfile.mkstemp(
                    prefix=".risk-budget-", suffix=".tmp", dir=str(out_dir)
                )
            except OSError as exc:
                raise OutputSafetyError("unable to create staging file") from exc
            tmp_path = Path(tmp_name)
            staged.append((label, tmp_path, dest))
            try:
                with os.fdopen(fd, "wb") as handle:
                    handle.write(payload_bytes)
                    handle.flush()
                    os.fsync(handle.fileno())
            except OSError as exc:
                raise OutputSafetyError("unable to write staging file") from exc
    except OutputSafetyError:
        for _label, tmp_path, _dest in staged:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
        raise

    replaced: list[str] = []
    remaining = list(staged)
    try:
        while remaining:
            label, tmp_path, dest = remaining[0]
            try:
                os.replace(tmp_path, dest)
            except OSError as exc:
                raise OutputSafetyError(
                    "atomic replacement failed", partial_replaced=list(replaced)
                ) from exc
            replaced.append(label)
            remaining.pop(0)
    except OutputSafetyError:
        for _label, tmp_path, _dest in remaining:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
        raise


def _build_parser() -> argparse.ArgumentParser:
    default_input = Path(__file__).resolve().parent / "example.json"
    parser = argparse.ArgumentParser(
        description=(
            "Offline deterministic portfolio risk-budget and stress-loss checker "
            "(synthetic fixtures only)."
        )
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=default_input,
        help="Path to synthetic JSON input file (default: example.json next to check.py).",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="as_json",
        help="Print formatted JSON report to stdout instead of Markdown.",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=None,
        help="Write risk-budget-report.json and risk-budget-report.md atomically to this directory.",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Exit 0 for pass, 1 for block, 2 for unknown.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    try:
        payload = _read_input_json(args.input)
    except StrictJsonError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2

    report = evaluate_risk_budget(payload)
    try:
        report_json = json.dumps(report, indent=2, allow_nan=False) + "\n"
    except ValueError:
        print("Error: unable to serialize strict JSON report", file=sys.stderr)
        return 2
    report_md = render_markdown(report)

    if args.out_dir is not None:
        try:
            write_reports_atomic(args.input, args.out_dir, report_json, report_md)
        except OutputSafetyError as exc:
            if exc.partial_replaced:
                replaced_list = ", ".join(exc.partial_replaced)
                print(
                    f"Error: {exc.safe_message}; partial replacement occurred "
                    f"({replaced_list}) — discard this run",
                    file=sys.stderr,
                )
            else:
                print(f"Error: {exc.safe_message}", file=sys.stderr)
            return 2

    sys.stdout.write(report_json if args.as_json else report_md)

    if args.strict:
        status = report["status"]
        if status == "pass":
            return 0
        if status == "block":
            return 1
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
