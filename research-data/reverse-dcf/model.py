#!/usr/bin/env python3
"""Offline Reverse DCF Valuation Calculator (pure Python 3.12+ stdlib).

Solves for the 5-year implied revenue CAGR that reconciles Enterprise Value
(market_cap + net_debt) with the discounted sum of 5-year explicit free cash
flows plus a Gordon Growth terminal value.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import date
import json
import math
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
from typing import Any, Callable, Sequence

SCHEMA_VERSION = 1

MONETARY_SCALE: dict[str, float] = {
    "ones": 1.0,
    "thousands": 1e3,
    "millions": 1e6,
    "billions": 1e9,
}

SHARE_SCALE: dict[str, float] = {
    "ones": 1.0,
    "thousands": 1e3,
    "millions": 1e6,
    "billions": 1e9,
}

REQUIRED_SOURCE_KEYS: tuple[str, ...] = (
    "share_price",
    "shares",
    "net_debt",
    "revenue",
    "fcf_margins",
    "discount_rate",
    "terminal_growth",
)

ALLOWED_TOP_LEVEL_KEYS: frozenset[str] = frozenset(
    {"synthetic", "company", "as_of_date", "units", "inputs", "sensitivity", "sources"}
)
ALLOWED_COMPANY_KEYS: frozenset[str] = frozenset({"name", "ticker"})
ALLOWED_UNITS_KEYS: frozenset[str] = frozenset(
    {"currency", "price_currency", "monetary_scale", "share_scale"}
)
ALLOWED_INPUTS_KEYS: frozenset[str] = frozenset(
    {
        "share_price",
        "price_date",
        "shares",
        "net_debt",
        "revenue",
        "fcf_margins",
        "discount_rate",
        "terminal_growth",
    }
)
ALLOWED_SENSITIVITY_KEYS: frozenset[str] = frozenset(
    {"discount_rates", "terminal_growth_rates"}
)
ALLOWED_SOURCE_ENTRY_KEYS: frozenset[str] = frozenset({"label", "as_of", "reference"})

CURRENCY_RE = re.compile(r"^[A-Z]{3}$")

DISCOUNT_RATE_MIN = 0.0
DISCOUNT_RATE_MAX = 1.0
TERMINAL_GROWTH_MIN = -0.20
TERMINAL_GROWTH_MAX = 0.50
FCF_MARGIN_MIN = -1.0
FCF_MARGIN_MAX = 1.0
MAX_SENSITIVITY_AXIS_LENGTH = 101

DEFAULT_MIN_GROWTH = -0.50
DEFAULT_MAX_GROWTH = 2.00
DEFAULT_TOL = 1e-9
DEFAULT_RESIDUAL_TOL = 1e-6
DEFAULT_MAX_ITERATIONS = 200


class InputParseError(ValueError):
    """Sanitized error for unreadable, non-UTF-8, or malformed JSON input."""

    def __init__(self, sanitized_message: str) -> None:
        super().__init__(sanitized_message)
        self.sanitized_message = sanitized_message


class NumericRangeError(ValueError):
    """Raised when an intermediate DCF calculation overflows or is non-finite."""


class OutputWriteError(OSError):
    """Sanitized error for output preflight, staging, or atomic replacement failure."""

    def __init__(
        self,
        sanitized_message: str,
        *,
        replaced_flags: tuple[str, ...] = (),
    ) -> None:
        super().__init__(sanitized_message)
        self.sanitized_message = sanitized_message
        self.replaced_flags = replaced_flags


@dataclass(frozen=True)
class YearlyProjection:
    year: int
    revenue: float
    fcf_margin: float
    fcf: float
    pv_fcf: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "year": self.year,
            "revenue": self.revenue,
            "fcf_margin": self.fcf_margin,
            "fcf": self.fcf,
            "pv_fcf": self.pv_fcf,
        }


@dataclass(frozen=True)
class DcfBreakdown:
    yearly_projections: tuple[YearlyProjection, ...]
    pv_explicit_fcf: float
    pv_terminal_value: float
    terminal_value_share: float | None
    total_pv: float


@dataclass(frozen=True)
class SolveResult:
    status: str  # "solved" | "no_solution" | "invalid_input"
    implied_revenue_cagr: float | None
    reason: str | None
    breakdown: DcfBreakdown | None
    iterations: int


def _strict_object_pairs_hook(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    obj: dict[str, Any] = {}
    for key, value in pairs:
        if key in obj:
            raise InputParseError("Duplicate JSON key detected in input.")
        obj[key] = value
    return obj


def parse_json_text(text: str) -> Any:
    """Parse JSON text while rejecting duplicate keys."""
    try:
        return json.loads(text, object_pairs_hook=_strict_object_pairs_hook)
    except InputParseError:
        raise
    except (json.JSONDecodeError, ValueError, RecursionError):
        raise InputParseError("Malformed JSON input.") from None


def load_input_json(path: Path) -> Any:
    """Read UTF-8 JSON file and reject duplicate keys without leaking paths."""
    try:
        raw_bytes = path.read_bytes()
    except OSError:
        raise InputParseError("Unable to read input file.") from None
    try:
        text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        raise InputParseError("Input file is not valid UTF-8.") from None
    return parse_json_text(text)


def _ensure_finite(value: float) -> float:
    if not math.isfinite(value):
        raise NumericRangeError("Intermediate valuation value is non-finite.")
    return value


def _check_margin_path_uniqueness(fcf_margins: Sequence[float]) -> bool:
    """Allow negative margins only before the first positive margin (ignoring zeros)."""
    seen_positive = False
    for margin in fcf_margins:
        if margin > 0.0:
            seen_positive = True
        elif margin < 0.0 and seen_positive:
            return False
    return True


def compute_dcf_pv(
    revenue: float,
    growth_rate: float,
    fcf_margins: Sequence[float],
    discount_rate: float,
    terminal_growth: float,
) -> DcfBreakdown:
    """Compute 5-year explicit FCF PV and Gordon Growth terminal value PV."""
    if len(fcf_margins) != 5:
        raise ValueError("fcf_margins must contain exactly 5 values.")
    if discount_rate <= terminal_growth:
        raise ValueError("discount_rate must be greater than terminal_growth.")
    if not (
        math.isfinite(revenue)
        and math.isfinite(growth_rate)
        and math.isfinite(discount_rate)
        and math.isfinite(terminal_growth)
    ):
        raise NumericRangeError("Non-finite input to DCF computation.")

    projections: list[YearlyProjection] = []
    pv_explicit_fcf = 0.0
    growth_factor = _ensure_finite(1.0 + growth_rate)
    discount_factor = _ensure_finite(1.0 + discount_rate)

    try:
        for year_idx, margin in enumerate(fcf_margins, start=1):
            if not math.isfinite(margin):
                raise NumericRangeError("Non-finite FCF margin.")
            rev_t = _ensure_finite(revenue * (growth_factor**year_idx))
            fcf_t = _ensure_finite(rev_t * margin)
            pv_fcf_t = _ensure_finite(fcf_t / (discount_factor**year_idx))
            pv_explicit_fcf = _ensure_finite(pv_explicit_fcf + pv_fcf_t)
            projections.append(
                YearlyProjection(
                    year=year_idx,
                    revenue=rev_t,
                    fcf_margin=float(margin),
                    fcf=fcf_t,
                    pv_fcf=pv_fcf_t,
                )
            )

        fcf_5 = projections[-1].fcf
        spread = _ensure_finite(discount_rate - terminal_growth)
        terminal_value_y5 = _ensure_finite(fcf_5 * (1.0 + terminal_growth) / spread)
        pv_terminal = _ensure_finite(terminal_value_y5 / (discount_factor**5))
        total_pv = _ensure_finite(pv_explicit_fcf + pv_terminal)
    except OverflowError:
        raise NumericRangeError("Numeric overflow during DCF computation.") from None

    terminal_share: float | None = None
    if total_pv != 0.0:
        share = pv_terminal / total_pv
        if math.isfinite(share):
            terminal_share = share

    return DcfBreakdown(
        yearly_projections=tuple(projections),
        pv_explicit_fcf=pv_explicit_fcf,
        pv_terminal_value=pv_terminal,
        terminal_value_share=terminal_share,
        total_pv=total_pv,
    )


def solve_implied_revenue_growth(
    enterprise_value: float,
    revenue: float,
    fcf_margins: Sequence[float],
    discount_rate: float,
    terminal_growth: float,
    *,
    min_growth: float = DEFAULT_MIN_GROWTH,
    max_growth: float = DEFAULT_MAX_GROWTH,
    tol: float = DEFAULT_TOL,
    max_iterations: int = DEFAULT_MAX_ITERATIONS,
    residual_tol: float = DEFAULT_RESIDUAL_TOL,
) -> SolveResult:
    """Solve for the unique 5-year implied revenue CAGR via bracketed bisection."""
    if not (
        math.isfinite(enterprise_value)
        and math.isfinite(revenue)
        and math.isfinite(discount_rate)
        and math.isfinite(terminal_growth)
        and math.isfinite(min_growth)
        and math.isfinite(max_growth)
        and math.isfinite(tol)
        and math.isfinite(residual_tol)
    ):
        return SolveResult("invalid_input", None, "numeric_range", None, 0)
    if enterprise_value <= 0.0:
        return SolveResult(
            "invalid_input", None, "non_positive_enterprise_value", None, 0
        )
    if revenue <= 0.0:
        return SolveResult("invalid_input", None, "non_positive_value", None, 0)
    if discount_rate <= terminal_growth:
        return SolveResult(
            "invalid_input",
            None,
            "discount_rate_not_greater_than_terminal_growth",
            None,
            0,
        )
    if len(fcf_margins) != 5:
        return SolveResult("invalid_input", None, "invalid_length", None, 0)
    if any(not math.isfinite(m) for m in fcf_margins):
        return SolveResult("invalid_input", None, "numeric_range", None, 0)
    if fcf_margins[-1] <= 0.0:
        return SolveResult(
            "invalid_input", None, "non_positive_terminal_fcf_margin", None, 0
        )
    if not _check_margin_path_uniqueness(fcf_margins):
        return SolveResult("invalid_input", None, "ambiguous_margin_path", None, 0)
    if min_growth <= -1.0 or min_growth >= max_growth:
        return SolveResult("invalid_input", None, "invalid_solver_bounds", None, 0)

    low_bd = compute_dcf_pv(
        revenue, min_growth, fcf_margins, discount_rate, terminal_growth
    )
    f_low = _ensure_finite(low_bd.total_pv - enterprise_value)
    if f_low == 0.0:
        return SolveResult("solved", float(min_growth), None, low_bd, 0)
    if f_low > 0.0:
        return SolveResult(
            "no_solution", None, "target_below_lower_bound", None, 0
        )

    high_bd = compute_dcf_pv(
        revenue, max_growth, fcf_margins, discount_rate, terminal_growth
    )
    f_high = _ensure_finite(high_bd.total_pv - enterprise_value)
    if f_high == 0.0:
        return SolveResult("solved", float(max_growth), None, high_bd, 0)
    if f_high < 0.0:
        return SolveResult(
            "no_solution", None, "target_above_upper_bound", None, 0
        )

    low = float(min_growth)
    high = float(max_growth)
    best_mid = (low + high) / 2.0
    best_bd = compute_dcf_pv(
        revenue, best_mid, fcf_margins, discount_rate, terminal_growth
    )
    best_rel_err = _ensure_finite(abs(best_bd.total_pv - enterprise_value) / enterprise_value)
    iterations_used = 0

    for iteration in range(1, max_iterations + 1):
        iterations_used = iteration
        mid = (low + high) / 2.0
        if mid == low or mid == high:
            break
        bd = compute_dcf_pv(revenue, mid, fcf_margins, discount_rate, terminal_growth)
        diff = _ensure_finite(bd.total_pv - enterprise_value)
        rel_err = _ensure_finite(abs(diff) / enterprise_value)
        if rel_err < best_rel_err:
            best_mid = mid
            best_bd = bd
            best_rel_err = rel_err
        if rel_err <= 1e-9:
            return SolveResult("solved", mid, None, bd, iteration)
        if diff < 0.0:
            low = mid
        else:
            high = mid
        if abs(high - low) <= tol and rel_err <= residual_tol:
            return SolveResult("solved", mid, None, bd, iteration)

    if best_rel_err <= residual_tol:
        return SolveResult("solved", best_mid, None, best_bd, iterations_used)
    return SolveResult("no_solution", None, "residual_not_met", None, iterations_used)


def build_sensitivity_table(
    enterprise_value: float,
    revenue: float,
    fcf_margins: Sequence[float],
    discount_rates: Sequence[float],
    terminal_growth_rates: Sequence[float],
    *,
    min_growth: float = DEFAULT_MIN_GROWTH,
    max_growth: float = DEFAULT_MAX_GROWTH,
    tol: float = DEFAULT_TOL,
    max_iterations: int = DEFAULT_MAX_ITERATIONS,
    residual_tol: float = DEFAULT_RESIDUAL_TOL,
) -> list[dict[str, Any]]:
    """Evaluate every (discount_rate, terminal_growth) pair without aborting on local failures."""
    cells: list[dict[str, Any]] = []
    for discount_rate in discount_rates:
        for terminal_growth in terminal_growth_rates:
            if discount_rate <= terminal_growth:
                cells.append(
                    {
                        "discount_rate": discount_rate,
                        "terminal_growth": terminal_growth,
                        "status": "invalid_rates",
                        "reason": "discount_rate_not_greater_than_terminal_growth",
                        "implied_revenue_cagr": None,
                    }
                )
                continue
            try:
                solved = solve_implied_revenue_growth(
                    enterprise_value=enterprise_value,
                    revenue=revenue,
                    fcf_margins=fcf_margins,
                    discount_rate=discount_rate,
                    terminal_growth=terminal_growth,
                    min_growth=min_growth,
                    max_growth=max_growth,
                    tol=tol,
                    max_iterations=max_iterations,
                    residual_tol=residual_tol,
                )
            except NumericRangeError:
                cells.append(
                    {
                        "discount_rate": discount_rate,
                        "terminal_growth": terminal_growth,
                        "status": "invalid_input",
                        "reason": "numeric_range",
                        "implied_revenue_cagr": None,
                    }
                )
                continue

            cells.append(
                {
                    "discount_rate": discount_rate,
                    "terminal_growth": terminal_growth,
                    "status": solved.status,
                    "reason": solved.reason,
                    "implied_revenue_cagr": (
                        solved.implied_revenue_cagr
                        if solved.status == "solved"
                        else None
                    ),
                }
            )
    return cells


def _parse_iso_date(raw: Any) -> tuple[date | None, str | None]:
    """Validate strict YYYY-MM-DD ISO-8601 date via exact round-trip."""
    if not isinstance(raw, str):
        return None, "invalid_type"
    try:
        parsed = date.fromisoformat(raw)
    except ValueError:
        return None, "invalid_date"
    if parsed.isoformat() != raw:
        return None, "invalid_date"
    return parsed, None


def _default_axis(
    base_value: float,
    offsets: tuple[float, ...],
    lower_exclusive: float,
    upper_exclusive: float,
) -> list[float]:
    values: list[float] = []
    seen: set[float] = set()
    for offset in offsets:
        candidate = round(base_value + offset, 10)
        if lower_exclusive < candidate < upper_exclusive and candidate not in seen:
            seen.add(candidate)
            values.append(candidate)
    return values


def evaluate_report(
    payload: Any,
    *,
    min_growth: float = DEFAULT_MIN_GROWTH,
    max_growth: float = DEFAULT_MAX_GROWTH,
    tol: float = DEFAULT_TOL,
    max_iterations: int = DEFAULT_MAX_ITERATIONS,
    residual_tol: float = DEFAULT_RESIDUAL_TOL,
) -> dict[str, Any]:
    """Validate input payload, solve base Reverse DCF and sensitivity grid, and build report."""
    invalid_errors: list[dict[str, str]] = []
    unknown_errors: list[dict[str, str]] = []
    missing_fields: list[str] = []
    missing_sources: list[str] = []

    def add_invalid(field: str, code: str, message: str) -> None:
        invalid_errors.append({"field": field, "code": code, "message": message})

    def add_unknown(field: str, code: str, message: str) -> None:
        if field not in missing_fields:
            missing_fields.append(field)
        unknown_errors.append({"field": field, "code": code, "message": message})

    solver_bounds = {
        "min_growth": min_growth,
        "max_growth": max_growth,
        "tolerance": tol,
        "residual_tolerance": residual_tol,
        "max_iterations": max_iterations,
    }

    empty_sensitivity: dict[str, Any] = {
        "discount_rates": [],
        "terminal_growth_rates": [],
        "cells": [],
    }

    if not isinstance(payload, dict):
        add_invalid("$", "invalid_type", "Top-level JSON value must be an object.")
        return {
            "schema_version": SCHEMA_VERSION,
            "synthetic": None,
            "status": "invalid_input",
            "data_completeness": "incomplete",
            "company": None,
            "as_of_date": None,
            "units": None,
            "assumptions": {
                "share_price": None,
                "price_date": None,
                "shares": None,
                "net_debt": None,
                "revenue": None,
                "fcf_margins": None,
                "discount_rate": None,
                "terminal_growth": None,
                "market_cap": None,
                "enterprise_value": None,
                "solver_bounds": solver_bounds,
            },
            "result": None,
            "sensitivity": empty_sensitivity,
            "sources": {},
            "missing_fields": missing_fields,
            "missing_sources": list(REQUIRED_SOURCE_KEYS),
            "validation_errors": invalid_errors,
            "reason": "invalid_type",
        }

    for key in sorted(payload.keys()):
        if key not in ALLOWED_TOP_LEVEL_KEYS:
            add_invalid(key, "unknown_key", f"Unknown top-level schema key: {key}.")

    # 1. synthetic flag (missing/null alone permits illustrative solve but marks incomplete)
    synthetic_value: bool | None = None
    if "synthetic" not in payload or payload["synthetic"] is None:
        missing_fields.append("synthetic")
    elif isinstance(payload["synthetic"], bool):
        synthetic_value = payload["synthetic"]
    else:
        add_invalid("synthetic", "invalid_type", "synthetic must be a boolean.")

    # 2. company
    company_out: dict[str, str | None] | None = None
    raw_company = payload.get("company")
    if "company" not in payload or raw_company is None:
        add_unknown("company", "missing_field", "Required object 'company' is missing.")
    elif not isinstance(raw_company, dict):
        add_invalid("company", "invalid_type", "'company' must be an object.")
    else:
        for key in sorted(raw_company.keys()):
            if key not in ALLOWED_COMPANY_KEYS:
                add_invalid(
                    f"company.{key}", "unknown_key", f"Unknown key in company: {key}."
                )
        company_out = {"name": None, "ticker": None}
        for field_name in ("name", "ticker"):
            path_key = f"company.{field_name}"
            if field_name not in raw_company or raw_company[field_name] is None:
                add_unknown(path_key, "missing_field", f"Missing required field '{path_key}'.")
            elif not isinstance(raw_company[field_name], str):
                add_invalid(path_key, "invalid_type", f"'{path_key}' must be a string.")
            elif raw_company[field_name].strip() == "":
                add_invalid(path_key, "empty_string", f"'{path_key}' must not be blank.")
            else:
                company_out[field_name] = raw_company[field_name]

    # 3. as_of_date
    as_of_date_obj: date | None = None
    as_of_date_str: str | None = None
    if "as_of_date" not in payload or payload["as_of_date"] is None:
        add_unknown("as_of_date", "missing_field", "Missing required field 'as_of_date'.")
    else:
        parsed_date, date_err = _parse_iso_date(payload["as_of_date"])
        if date_err == "invalid_type":
            add_invalid("as_of_date", "invalid_type", "'as_of_date' must be an ISO-8601 date string.")
        elif date_err == "invalid_date":
            add_invalid("as_of_date", "invalid_date", "'as_of_date' must be a valid YYYY-MM-DD date.")
        else:
            as_of_date_obj = parsed_date
            as_of_date_str = payload["as_of_date"]

    # 4. units
    units_out: dict[str, str | None] | None = None
    raw_units = payload.get("units")
    if "units" not in payload or raw_units is None:
        add_unknown("units", "missing_field", "Required object 'units' is missing.")
    elif not isinstance(raw_units, dict):
        add_invalid("units", "invalid_type", "'units' must be an object.")
    else:
        for key in sorted(raw_units.keys()):
            if key not in ALLOWED_UNITS_KEYS:
                add_invalid(f"units.{key}", "unknown_key", f"Unknown key in units: {key}.")
        units_out = {
            "currency": None,
            "price_currency": None,
            "monetary_scale": None,
            "share_scale": None,
        }
        for c_field in ("currency", "price_currency"):
            path_key = f"units.{c_field}"
            if c_field not in raw_units or raw_units[c_field] is None:
                add_unknown(path_key, "missing_field", f"Missing required field '{path_key}'.")
            elif not isinstance(raw_units[c_field], str):
                add_invalid(path_key, "invalid_type", f"'{path_key}' must be a string.")
            elif not CURRENCY_RE.fullmatch(raw_units[c_field]):
                add_invalid(
                    path_key,
                    "invalid_currency",
                    f"'{path_key}' must be a 3-letter uppercase ASCII ISO currency code.",
                )
            else:
                units_out[c_field] = raw_units[c_field]

        if (
            units_out["currency"] is not None
            and units_out["price_currency"] is not None
            and units_out["price_currency"] != units_out["currency"]
        ):
            add_invalid(
                "units.price_currency",
                "unit_mismatch",
                "price_currency must match currency; implicit FX conversion is forbidden.",
            )

        for s_field, scale_map in (
            ("monetary_scale", MONETARY_SCALE),
            ("share_scale", SHARE_SCALE),
        ):
            path_key = f"units.{s_field}"
            if s_field not in raw_units or raw_units[s_field] is None:
                add_unknown(path_key, "missing_field", f"Missing required field '{path_key}'.")
            elif not isinstance(raw_units[s_field], str):
                add_invalid(path_key, "invalid_type", f"'{path_key}' must be a string.")
            elif raw_units[s_field] not in scale_map:
                add_invalid(
                    path_key,
                    "invalid_scale",
                    f"'{path_key}' must be one of ones, thousands, millions, billions.",
                )
            else:
                units_out[s_field] = raw_units[s_field]

    # 5. inputs
    share_price: float | None = None
    price_date_obj: date | None = None
    price_date_str: str | None = None
    shares: float | None = None
    net_debt: float | None = None
    revenue: float | None = None
    fcf_margins_out: list[float | None] | None = None
    fcf_margins_valid: list[float] | None = None
    discount_rate: float | None = None
    terminal_growth: float | None = None

    def validate_required_number(
        container: dict[str, Any], key: str
    ) -> float | None:
        path_key = f"inputs.{key}"
        if key not in container or container[key] is None:
            add_unknown(path_key, "missing_field", f"Missing required numeric field '{path_key}'.")
            return None
        val = container[key]
        if isinstance(val, bool):
            add_unknown(
                path_key,
                "boolean_not_number",
                f"'{path_key}' must be a finite number, not a boolean.",
            )
            return None
        if not isinstance(val, (int, float)):
            add_invalid(path_key, "invalid_type", f"'{path_key}' must be a number.")
            return None
        try:
            fval = float(val)
        except OverflowError:
            add_unknown(
                path_key,
                "non_finite_number",
                f"'{path_key}' must be a finite number.",
            )
            return None
        if not math.isfinite(fval):
            add_unknown(
                path_key,
                "non_finite_number",
                f"'{path_key}' must be a finite number.",
            )
            return None
        return fval

    raw_inputs = payload.get("inputs")
    if "inputs" not in payload or raw_inputs is None:
        add_unknown("inputs", "missing_field", "Required object 'inputs' is missing.")
    elif not isinstance(raw_inputs, dict):
        add_invalid("inputs", "invalid_type", "'inputs' must be an object.")
    else:
        for key in sorted(raw_inputs.keys()):
            if key not in ALLOWED_INPUTS_KEYS:
                add_invalid(
                    f"inputs.{key}", "unknown_key", f"Unknown key in inputs: {key}."
                )

        share_price = validate_required_number(raw_inputs, "share_price")
        if share_price is not None and share_price <= 0.0:
            add_invalid(
                "inputs.share_price",
                "non_positive_value",
                "'inputs.share_price' must be greater than 0.",
            )

        if "price_date" not in raw_inputs or raw_inputs["price_date"] is None:
            add_unknown(
                "inputs.price_date",
                "missing_field",
                "Missing required field 'inputs.price_date'.",
            )
        else:
            parsed_pd, pd_err = _parse_iso_date(raw_inputs["price_date"])
            if pd_err == "invalid_type":
                add_invalid(
                    "inputs.price_date",
                    "invalid_type",
                    "'inputs.price_date' must be an ISO-8601 date string.",
                )
            elif pd_err == "invalid_date":
                add_invalid(
                    "inputs.price_date",
                    "invalid_date",
                    "'inputs.price_date' must be a valid YYYY-MM-DD date.",
                )
            else:
                price_date_obj = parsed_pd
                price_date_str = raw_inputs["price_date"]
                if as_of_date_obj is not None and price_date_obj is not None and price_date_obj > as_of_date_obj:
                    add_invalid(
                        "inputs.price_date",
                        "price_date_after_as_of_date",
                        "'inputs.price_date' must not be later than 'as_of_date'.",
                    )

        shares = validate_required_number(raw_inputs, "shares")
        if shares is not None and shares <= 0.0:
            add_invalid(
                "inputs.shares",
                "non_positive_value",
                "'inputs.shares' must be greater than 0.",
            )

        net_debt = validate_required_number(raw_inputs, "net_debt")

        revenue = validate_required_number(raw_inputs, "revenue")
        if revenue is not None and revenue <= 0.0:
            add_invalid(
                "inputs.revenue",
                "non_positive_value",
                "'inputs.revenue' must be greater than 0.",
            )

        # fcf_margins
        if "fcf_margins" not in raw_inputs or raw_inputs["fcf_margins"] is None:
            add_unknown(
                "inputs.fcf_margins",
                "missing_field",
                "Missing required field 'inputs.fcf_margins'.",
            )
        elif not isinstance(raw_inputs["fcf_margins"], list):
            add_invalid(
                "inputs.fcf_margins",
                "invalid_type",
                "'inputs.fcf_margins' must be a list of 5 numbers.",
            )
        elif len(raw_inputs["fcf_margins"]) != 5:
            add_invalid(
                "inputs.fcf_margins",
                "invalid_length",
                "'inputs.fcf_margins' must contain exactly 5 yearly margins.",
            )
        else:
            parsed_margins: list[float | None] = []
            all_margins_ok = True
            for idx, item in enumerate(raw_inputs["fcf_margins"]):
                m_path = f"inputs.fcf_margins[{idx}]"
                if item is None:
                    add_unknown(m_path, "missing_field", f"Missing FCF margin at '{m_path}'.")
                    parsed_margins.append(None)
                    all_margins_ok = False
                elif isinstance(item, bool):
                    add_unknown(
                        m_path,
                        "boolean_not_number",
                        f"'{m_path}' must be a finite decimal, not a boolean.",
                    )
                    parsed_margins.append(None)
                    all_margins_ok = False
                elif not isinstance(item, (int, float)):
                    add_invalid(m_path, "invalid_type", f"'{m_path}' must be a number.")
                    parsed_margins.append(None)
                    all_margins_ok = False
                else:
                    try:
                        m_val = float(item)
                    except OverflowError:
                        m_val = math.inf
                    if not math.isfinite(m_val):
                        add_unknown(
                            m_path,
                            "non_finite_number",
                            f"'{m_path}' must be a finite number.",
                        )
                        parsed_margins.append(None)
                        all_margins_ok = False
                    else:
                        parsed_margins.append(m_val)
                        if m_val < FCF_MARGIN_MIN or m_val > FCF_MARGIN_MAX:
                            add_invalid(
                                m_path,
                                "margin_out_of_range",
                                f"'{m_path}' must be a decimal between -1.0 and 1.0.",
                            )
                            all_margins_ok = False

            fcf_margins_out = parsed_margins
            if all_margins_ok:
                margins_floats = [m for m in parsed_margins if m is not None]
                if margins_floats[-1] <= 0.0:
                    add_invalid(
                        "inputs.fcf_margins[4]",
                        "non_positive_terminal_fcf_margin",
                        "Year-5 FCF margin must be positive for Gordon Growth terminal value.",
                    )
                elif not _check_margin_path_uniqueness(margins_floats):
                    add_invalid(
                        "inputs.fcf_margins",
                        "ambiguous_margin_path",
                        "Negative FCF margins are only permitted before the first positive margin.",
                    )
                else:
                    fcf_margins_valid = margins_floats

        discount_rate = validate_required_number(raw_inputs, "discount_rate")
        if discount_rate is not None and not (
            DISCOUNT_RATE_MIN < discount_rate < DISCOUNT_RATE_MAX
        ):
            add_invalid(
                "inputs.discount_rate",
                "discount_rate_out_of_range",
                "'inputs.discount_rate' must be a decimal strictly between 0.0 and 1.0.",
            )

        terminal_growth = validate_required_number(raw_inputs, "terminal_growth")
        if terminal_growth is not None and not (
            TERMINAL_GROWTH_MIN < terminal_growth < TERMINAL_GROWTH_MAX
        ):
            add_invalid(
                "inputs.terminal_growth",
                "terminal_growth_out_of_range",
                "'inputs.terminal_growth' must be a decimal strictly between -0.20 and 0.50.",
            )

        if (
            discount_rate is not None
            and terminal_growth is not None
            and DISCOUNT_RATE_MIN < discount_rate < DISCOUNT_RATE_MAX
            and TERMINAL_GROWTH_MIN < terminal_growth < TERMINAL_GROWTH_MAX
            and discount_rate <= terminal_growth
        ):
            add_invalid(
                "inputs.discount_rate",
                "discount_rate_not_greater_than_terminal_growth",
                "'inputs.discount_rate' must be strictly greater than 'inputs.terminal_growth'.",
            )

    # 6. sensitivity axes validation
    supplied_discount_axis: list[float] | None = None
    supplied_terminal_axis: list[float] | None = None
    if "sensitivity" in payload:
        raw_sens = payload["sensitivity"]
        if not isinstance(raw_sens, dict):
            add_invalid("sensitivity", "invalid_type", "'sensitivity' must be an object.")
        else:
            for key in sorted(raw_sens.keys()):
                if key not in ALLOWED_SENSITIVITY_KEYS:
                    add_invalid(
                        f"sensitivity.{key}",
                        "unknown_key",
                        f"Unknown key in sensitivity: {key}.",
                    )

            def validate_axis(
                axis_key: str, lower_excl: float, upper_excl: float
            ) -> list[float] | None:
                if axis_key not in raw_sens:
                    return None
                axis_path = f"sensitivity.{axis_key}"
                raw_axis = raw_sens[axis_key]
                if not isinstance(raw_axis, list):
                    add_invalid(axis_path, "invalid_type", f"'{axis_path}' must be a list.")
                    return None
                if len(raw_axis) == 0:
                    add_invalid(axis_path, "empty_axis", f"'{axis_path}' must not be empty.")
                    return None
                if len(raw_axis) > MAX_SENSITIVITY_AXIS_LENGTH:
                    add_invalid(
                        axis_path,
                        "axis_too_large",
                        f"'{axis_path}' must contain at most {MAX_SENSITIVITY_AXIS_LENGTH} values.",
                    )
                    return None
                values: list[float] = []
                seen: set[float] = set()
                axis_ok = True
                for idx, item in enumerate(raw_axis):
                    elem_path = f"{axis_path}[{idx}]"
                    if isinstance(item, bool) or not isinstance(item, (int, float)):
                        add_invalid(
                            elem_path,
                            "invalid_type",
                            f"'{elem_path}' must be a finite number.",
                        )
                        axis_ok = False
                        continue
                    try:
                        fval = float(item)
                    except OverflowError:
                        fval = math.inf
                    if not math.isfinite(fval):
                        add_invalid(
                            elem_path,
                            "non_finite_number",
                            f"'{elem_path}' must be a finite number.",
                        )
                        axis_ok = False
                        continue
                    if not (lower_excl < fval < upper_excl):
                        add_invalid(
                            elem_path,
                            "axis_value_out_of_range",
                            f"'{elem_path}' is outside the valid decimal range.",
                        )
                        axis_ok = False
                        continue
                    if fval in seen:
                        add_invalid(
                            elem_path,
                            "duplicate_axis_value",
                            f"'{elem_path}' duplicates an earlier value on '{axis_path}'.",
                        )
                        axis_ok = False
                        continue
                    seen.add(fval)
                    values.append(fval)
                return values if axis_ok else None

            supplied_discount_axis = validate_axis(
                "discount_rates", DISCOUNT_RATE_MIN, DISCOUNT_RATE_MAX
            )
            supplied_terminal_axis = validate_axis(
                "terminal_growth_rates", TERMINAL_GROWTH_MIN, TERMINAL_GROWTH_MAX
            )

    # 7. sources provenance (dynamic map; missing/undated/incomplete entries go in missing_sources)
    sources_out: dict[str, dict[str, str | None]] = {}
    if "sources" not in payload or payload["sources"] is None:
        missing_sources.extend(REQUIRED_SOURCE_KEYS)
    elif not isinstance(payload["sources"], dict):
        add_invalid("sources", "invalid_type", "'sources' must be an object mapping input names to provenance records.")
        missing_sources.extend(REQUIRED_SOURCE_KEYS)
    else:
        raw_sources: dict[str, Any] = payload["sources"]
        # Validate all entries present in sources (both required and any extra dynamic entries)
        ordered_source_keys = list(REQUIRED_SOURCE_KEYS) + [
            k for k in sorted(raw_sources.keys()) if k not in REQUIRED_SOURCE_KEYS
        ]
        for s_key in ordered_source_keys:
            is_required = s_key in REQUIRED_SOURCE_KEYS
            if s_key not in raw_sources or raw_sources[s_key] is None:
                if is_required:
                    missing_sources.append(s_key)
                continue
            entry = raw_sources[s_key]
            entry_path = f"sources.{s_key}"
            if not isinstance(entry, dict):
                add_invalid(entry_path, "invalid_type", f"'{entry_path}' must be an object.")
                if is_required:
                    missing_sources.append(s_key)
                continue
            for sub_key in sorted(entry.keys()):
                if sub_key not in ALLOWED_SOURCE_ENTRY_KEYS:
                    add_invalid(
                        f"{entry_path}.{sub_key}",
                        "unknown_key",
                        f"Unknown key in source entry: {sub_key}.",
                    )

            sanitized_entry: dict[str, str | None] = {
                "label": None,
                "as_of": None,
                "reference": None,
            }
            entry_incomplete = False

            for text_field in ("label", "reference"):
                tf_path = f"{entry_path}.{text_field}"
                if text_field not in entry or entry[text_field] is None:
                    entry_incomplete = True
                elif not isinstance(entry[text_field], str):
                    add_invalid(tf_path, "invalid_type", f"'{tf_path}' must be a string.")
                    entry_incomplete = True
                elif entry[text_field].strip() == "":
                    add_invalid(tf_path, "empty_string", f"'{tf_path}' must not be blank.")
                    entry_incomplete = True
                else:
                    sanitized_entry[text_field] = entry[text_field]

            as_of_path = f"{entry_path}.as_of"
            if "as_of" not in entry or entry["as_of"] is None:
                entry_incomplete = True
            else:
                src_date, src_date_err = _parse_iso_date(entry["as_of"])
                if src_date_err == "invalid_type":
                    add_invalid(
                        as_of_path,
                        "invalid_type",
                        f"'{as_of_path}' must be an ISO-8601 date string or null.",
                    )
                    entry_incomplete = True
                elif src_date_err == "invalid_date":
                    add_invalid(
                        as_of_path,
                        "invalid_date",
                        f"'{as_of_path}' must be a valid YYYY-MM-DD date.",
                    )
                    entry_incomplete = True
                else:
                    sanitized_entry["as_of"] = entry["as_of"]
                    if (
                        as_of_date_obj is not None
                        and src_date is not None
                        and src_date > as_of_date_obj
                    ):
                        add_invalid(
                            as_of_path,
                            "source_date_after_as_of_date",
                            f"'{as_of_path}' must not be later than 'as_of_date'.",
                        )
                    if (
                        s_key == "share_price"
                        and price_date_obj is not None
                        and src_date is not None
                        and src_date != price_date_obj
                    ):
                        add_invalid(
                            as_of_path,
                            "share_price_source_date_mismatch",
                            "'sources.share_price.as_of' must match 'inputs.price_date'.",
                        )

            sources_out[s_key] = sanitized_entry
            if is_required and entry_incomplete and s_key not in missing_sources:
                missing_sources.append(s_key)

    # 8. Unit normalization & EV computation (when required numeric inputs & scales are valid)
    market_cap: float | None = None
    enterprise_value: float | None = None
    if (
        share_price is not None
        and share_price > 0.0
        and shares is not None
        and shares > 0.0
        and net_debt is not None
        and units_out is not None
        and units_out["monetary_scale"] is not None
        and units_out["share_scale"] is not None
    ):
        try:
            scale_ratio = SHARE_SCALE[units_out["share_scale"]] / MONETARY_SCALE[units_out["monetary_scale"]]
            mc = share_price * shares * scale_ratio
            ev = mc + net_debt
            if not (math.isfinite(mc) and math.isfinite(ev)):
                add_invalid(
                    "inputs",
                    "numeric_range",
                    "Computed market cap or enterprise value overflowed finite numeric bounds.",
                )
            else:
                market_cap = mc
                enterprise_value = ev
                if enterprise_value <= 0.0:
                    add_invalid(
                        "inputs.net_debt",
                        "non_positive_enterprise_value",
                        "Computed enterprise value must be greater than 0.",
                    )
        except OverflowError:
            add_invalid(
                "inputs",
                "numeric_range",
                "Computed market cap or enterprise value overflowed finite numeric bounds.",
            )

    assumptions_out: dict[str, Any] = {
        "share_price": share_price,
        "price_date": price_date_str,
        "shares": shares,
        "net_debt": net_debt,
        "revenue": revenue,
        "fcf_margins": fcf_margins_out,
        "discount_rate": discount_rate,
        "terminal_growth": terminal_growth,
        "market_cap": market_cap,
        "enterprise_value": enterprise_value,
        "solver_bounds": solver_bounds,
    }

    all_errors = invalid_errors + unknown_errors

    # Classify invalid_input BEFORE unknown; never solve invalid/unknown cases
    if invalid_errors:
        return {
            "schema_version": SCHEMA_VERSION,
            "synthetic": synthetic_value,
            "status": "invalid_input",
            "data_completeness": "incomplete",
            "company": company_out,
            "as_of_date": as_of_date_str,
            "units": units_out,
            "assumptions": assumptions_out,
            "result": None,
            "sensitivity": empty_sensitivity,
            "sources": sources_out,
            "missing_fields": missing_fields,
            "missing_sources": missing_sources,
            "validation_errors": all_errors,
            "reason": invalid_errors[0]["code"],
        }

    if unknown_errors:
        return {
            "schema_version": SCHEMA_VERSION,
            "synthetic": synthetic_value,
            "status": "unknown",
            "data_completeness": "incomplete",
            "company": company_out,
            "as_of_date": as_of_date_str,
            "units": units_out,
            "assumptions": assumptions_out,
            "result": None,
            "sensitivity": empty_sensitivity,
            "sources": sources_out,
            "missing_fields": missing_fields,
            "missing_sources": missing_sources,
            "validation_errors": all_errors,
            "reason": unknown_errors[0]["code"],
        }

    assert enterprise_value is not None
    assert revenue is not None
    assert fcf_margins_valid is not None
    assert discount_rate is not None
    assert terminal_growth is not None

    # 9. Solve base Reverse DCF
    try:
        solve_res = solve_implied_revenue_growth(
            enterprise_value=enterprise_value,
            revenue=revenue,
            fcf_margins=fcf_margins_valid,
            discount_rate=discount_rate,
            terminal_growth=terminal_growth,
            min_growth=min_growth,
            max_growth=max_growth,
            tol=tol,
            max_iterations=max_iterations,
            residual_tol=residual_tol,
        )
    except NumericRangeError:
        add_invalid(
            "inputs",
            "numeric_range",
            "Intermediate valuation calculation overflowed finite numeric bounds.",
        )
        return {
            "schema_version": SCHEMA_VERSION,
            "synthetic": synthetic_value,
            "status": "invalid_input",
            "data_completeness": "incomplete",
            "company": company_out,
            "as_of_date": as_of_date_str,
            "units": units_out,
            "assumptions": assumptions_out,
            "result": None,
            "sensitivity": empty_sensitivity,
            "sources": sources_out,
            "missing_fields": missing_fields,
            "missing_sources": missing_sources,
            "validation_errors": invalid_errors,
            "reason": "numeric_range",
        }

    if solve_res.status == "invalid_input":
        reason_code = solve_res.reason or "invalid_input"
        add_invalid("inputs", reason_code, "Solver rejected invalid input configuration.")
        return {
            "schema_version": SCHEMA_VERSION,
            "synthetic": synthetic_value,
            "status": "invalid_input",
            "data_completeness": "incomplete",
            "company": company_out,
            "as_of_date": as_of_date_str,
            "units": units_out,
            "assumptions": assumptions_out,
            "result": None,
            "sensitivity": empty_sensitivity,
            "sources": sources_out,
            "missing_fields": missing_fields,
            "missing_sources": missing_sources,
            "validation_errors": invalid_errors,
            "reason": reason_code,
        }

    # 10. Build sensitivity table
    discount_axis = (
        supplied_discount_axis
        if supplied_discount_axis is not None
        else _default_axis(
            discount_rate,
            (-0.02, -0.01, 0.0, 0.01, 0.02),
            DISCOUNT_RATE_MIN,
            DISCOUNT_RATE_MAX,
        )
    )
    terminal_axis = (
        supplied_terminal_axis
        if supplied_terminal_axis is not None
        else _default_axis(
            terminal_growth,
            (-0.01, -0.005, 0.0, 0.005, 0.01),
            TERMINAL_GROWTH_MIN,
            TERMINAL_GROWTH_MAX,
        )
    )
    sensitivity_cells = build_sensitivity_table(
        enterprise_value=enterprise_value,
        revenue=revenue,
        fcf_margins=fcf_margins_valid,
        discount_rates=discount_axis,
        terminal_growth_rates=terminal_axis,
        min_growth=min_growth,
        max_growth=max_growth,
        tol=tol,
        max_iterations=max_iterations,
        residual_tol=residual_tol,
    )

    result_out: dict[str, Any] | None = None
    if solve_res.status == "solved" and solve_res.breakdown is not None:
        bd = solve_res.breakdown
        result_out = {
            "total_pv": bd.total_pv,
            "implied_revenue_cagr": solve_res.implied_revenue_cagr,
            "pv_explicit_fcf": bd.pv_explicit_fcf,
            "pv_terminal_value": bd.pv_terminal_value,
            "terminal_value_share": bd.terminal_value_share,
            "yearly_projections": [p.to_dict() for p in bd.yearly_projections],
        }

    data_completeness = (
        "complete"
        if (synthetic_value is not None and not missing_fields and not missing_sources)
        else "incomplete"
    )

    return {
        "schema_version": SCHEMA_VERSION,
        "synthetic": synthetic_value,
        "status": solve_res.status,
        "data_completeness": data_completeness,
        "company": company_out,
        "as_of_date": as_of_date_str,
        "units": units_out,
        "assumptions": assumptions_out,
        "result": result_out,
        "sensitivity": {
            "discount_rates": discount_axis,
            "terminal_growth_rates": terminal_axis,
            "cells": sensitivity_cells,
        },
        "sources": sources_out,
        "missing_fields": missing_fields,
        "missing_sources": missing_sources,
        "validation_errors": [],
        "reason": solve_res.reason,
    }


_MD_ESCAPE_RE = re.compile(r"([\\|`*_#~\[\]()<>])")


def escape_markdown(text: str) -> str:
    """Escape untrusted text so it cannot break Markdown structure or inject links/HTML."""
    collapsed = re.sub(r"[\r\n\t]+", " ", text)
    return _MD_ESCAPE_RE.sub(r"\\\1", collapsed)


def _escape_markdown_code(text: str) -> str:
    """Sanitize text placed inside an inline Markdown code span within a table/list."""
    collapsed = re.sub(r"[\r\n\t]+", " ", text)
    return collapsed.replace("`", "'").replace("|", "\\|")


def _fmt_pct(value: float | None) -> str:
    if value is None:
        return "N/A"
    return f"{value * 100.0:.2f}%"


def _fmt_num(value: float | None) -> str:
    if value is None:
        return "N/A"
    return f"{value:,.2f}"


def render_json(report: dict[str, Any]) -> str:
    """Serialize report to strict UTF-8-ready JSON with allow_nan=False."""
    return json.dumps(report, indent=2, allow_nan=False) + "\n"


def render_markdown(report: dict[str, Any]) -> str:
    """Render a human-readable Markdown summary with escaped untrusted fields."""
    lines: list[str] = []

    company = report.get("company") or {}
    raw_name = company.get("name")
    raw_ticker = company.get("ticker")
    name_str = escape_markdown(raw_name) if isinstance(raw_name, str) else "Unknown"
    ticker_str = escape_markdown(raw_ticker) if isinstance(raw_ticker, str) else "N/A"
    synthetic = report.get("synthetic")
    synthetic_label = (
        "true" if synthetic is True else ("false" if synthetic is False else "unknown")
    )

    lines.append(f"# Reverse DCF Valuation: {name_str} ({ticker_str})")
    lines.append("")
    if synthetic is True:
        lines.append("> Synthetic offline fixture (`synthetic: true`). Not real market data.")
        lines.append("")
    elif synthetic is None:
        lines.append("> Warning: `synthetic` flag is missing (`null`); report is incomplete.")
        lines.append("")

    as_of_raw = report.get("as_of_date")
    as_of_str = escape_markdown(as_of_raw) if isinstance(as_of_raw, str) else "N/A"
    lines.append(f"- **Status:** `{report['status']}`")
    lines.append(f"- **Data Completeness:** `{report['data_completeness']}`")
    lines.append(f"- **Synthetic:** `{synthetic_label}`")
    lines.append(f"- **As-Of Date:** `{as_of_str}`")
    if report.get("reason"):
        lines.append(f"- **Reason:** `{_escape_markdown_code(str(report['reason']))}`")
    lines.append("")

    units = report.get("units") or {}
    currency = escape_markdown(units["currency"]) if isinstance(units.get("currency"), str) else "N/A"
    monetary_scale = (
        escape_markdown(units["monetary_scale"])
        if isinstance(units.get("monetary_scale"), str)
        else "N/A"
    )
    share_scale = (
        escape_markdown(units["share_scale"])
        if isinstance(units.get("share_scale"), str)
        else "N/A"
    )

    assumptions = report.get("assumptions") or {}
    margins = assumptions.get("fcf_margins")
    margins_str = (
        ", ".join(_fmt_pct(m) for m in margins) if isinstance(margins, list) else "N/A"
    )
    price_date_raw = assumptions.get("price_date")
    price_date_str = (
        escape_markdown(price_date_raw) if isinstance(price_date_raw, str) else "N/A"
    )

    lines.append("## Assumptions")
    lines.append("")
    lines.append("| Metric | Value |")
    lines.append("| --- | --- |")
    lines.append(f"| Currency / Monetary Scale | {currency} ({monetary_scale}) |")
    lines.append(f"| Share Price ({price_date_str}) | {_fmt_num(assumptions.get('share_price'))} {currency} |")
    lines.append(f"| Shares ({share_scale}) | {_fmt_num(assumptions.get('shares'))} |")
    lines.append(f"| Market Cap ({monetary_scale}) | {_fmt_num(assumptions.get('market_cap'))} {currency} |")
    lines.append(f"| Net Debt ({monetary_scale}) | {_fmt_num(assumptions.get('net_debt'))} {currency} |")
    lines.append(f"| Enterprise Value ({monetary_scale}) | {_fmt_num(assumptions.get('enterprise_value'))} {currency} |")
    lines.append(f"| Base Revenue ({monetary_scale}) | {_fmt_num(assumptions.get('revenue'))} {currency} |")
    lines.append(f"| Explicit 5Y FCF Margins | {margins_str} |")
    lines.append(f"| Discount Rate | {_fmt_pct(assumptions.get('discount_rate'))} |")
    lines.append(f"| Terminal Growth Rate | {_fmt_pct(assumptions.get('terminal_growth'))} |")
    lines.append("")

    result = report.get("result")
    if isinstance(result, dict):
        projections = result.get("yearly_projections") or []
        y5 = projections[-1] if projections else {}
        lines.append("## Implied Valuation Result")
        lines.append("")
        lines.append("| Metric | Value |")
        lines.append("| --- | --- |")
        lines.append(f"| Implied 5Y Revenue CAGR | **{_fmt_pct(result.get('implied_revenue_cagr'))}** |")
        lines.append(f"| Year-5 Revenue ({monetary_scale}) | {_fmt_num(y5.get('revenue'))} {currency} |")
        lines.append(f"| Year-5 FCF ({monetary_scale}) | {_fmt_num(y5.get('fcf'))} {currency} |")
        lines.append(f"| PV Explicit 5Y FCF ({monetary_scale}) | {_fmt_num(result.get('pv_explicit_fcf'))} {currency} |")
        lines.append(f"| PV Terminal Value ({monetary_scale}) | {_fmt_num(result.get('pv_terminal_value'))} {currency} |")
        lines.append(f"| Terminal Value Share | {_fmt_pct(result.get('terminal_value_share'))} |")
        lines.append(f"| Total PV ({monetary_scale}) | {_fmt_num(result.get('total_pv'))} {currency} |")
        lines.append("")

        if projections:
            lines.append("### Explicit 5-Year Projections")
            lines.append("")
            lines.append(f"| Year | Revenue ({monetary_scale}) | FCF Margin | FCF ({monetary_scale}) | PV of FCF ({monetary_scale}) |")
            lines.append("| --- | ---: | ---: | ---: | ---: |")
            for row in projections:
                lines.append(
                    f"| Year {row['year']} | {_fmt_num(row['revenue'])} | {_fmt_pct(row['fcf_margin'])} | {_fmt_num(row['fcf'])} | {_fmt_num(row['pv_fcf'])} |"
                )
            lines.append("")

    sensitivity = report.get("sensitivity") or {}
    d_rates = sensitivity.get("discount_rates") or []
    t_rates = sensitivity.get("terminal_growth_rates") or []
    cells = sensitivity.get("cells") or []
    if d_rates and t_rates and cells:
        cell_lookup = {
            (c["discount_rate"], c["terminal_growth"]): c for c in cells
        }
        lines.append("## Sensitivity Table (Implied 5Y Revenue CAGR)")
        lines.append("")
        header = "| Discount Rate \\ Terminal Growth | " + " | ".join(
            _fmt_pct(g) for g in t_rates
        ) + " |"
        sep = "| --- | " + " | ".join("---:" for _ in t_rates) + " |"
        lines.append(header)
        lines.append(sep)
        for r in d_rates:
            row_cells: list[str] = []
            for gt in t_rates:
                cell = cell_lookup.get((r, gt))
                if cell is None:
                    row_cells.append("N/A")
                elif cell["status"] == "solved":
                    row_cells.append(_fmt_pct(cell["implied_revenue_cagr"]))
                elif cell["status"] == "invalid_rates":
                    row_cells.append("N/A (r <= g_t)")
                else:
                    row_cells.append("No solution")
            lines.append(f"| {_fmt_pct(r)} | " + " | ".join(row_cells) + " |")
        lines.append("")

    sources = report.get("sources") or {}
    if sources:
        lines.append("## Input Sources")
        lines.append("")
        lines.append("| Input | Label | As-Of | Reference |")
        lines.append("| --- | --- | --- | --- |")
        for key in sources:
            entry = sources[key]
            label_s = escape_markdown(entry["label"]) if isinstance(entry.get("label"), str) else "N/A"
            as_of_s = escape_markdown(entry["as_of"]) if isinstance(entry.get("as_of"), str) else "N/A"
            ref_s = escape_markdown(entry["reference"]) if isinstance(entry.get("reference"), str) else "N/A"
            lines.append(f"| `{_escape_markdown_code(key)}` | {label_s} | {as_of_s} | {ref_s} |")
        lines.append("")

    missing_fields = report.get("missing_fields") or []
    missing_sources = report.get("missing_sources") or []
    validation_errors = report.get("validation_errors") or []
    if missing_fields or missing_sources or validation_errors:
        lines.append("## Diagnostics")
        lines.append("")
        if missing_fields:
            lines.append(
                "- **Missing Fields:** "
                + ", ".join(f"`{_escape_markdown_code(f)}`" for f in missing_fields)
            )
        if missing_sources:
            lines.append(
                "- **Missing / Incomplete Sources:** "
                + ", ".join(f"`{_escape_markdown_code(s)}`" for s in missing_sources)
            )
        for err in validation_errors:
            lines.append(
                f"- `{_escape_markdown_code(err['field'])}` (`{_escape_markdown_code(err['code'])}`): "
                f"{escape_markdown(err['message'])}"
            )
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def _preflight_destinations(
    destinations: Sequence[tuple[str, Path]],
    input_path: Path,
) -> None:
    """Validate all output destinations before staging or writing any bytes."""
    canonical_input = os.path.realpath(input_path)
    seen_canonical: dict[str, str] = {}
    seen_paths: list[tuple[str, Path]] = []

    for flag, dest in destinations:
        raw_str = str(dest)
        if not raw_str or raw_str.endswith(os.sep) or (os.altsep and raw_str.endswith(os.altsep)):
            raise OutputWriteError(f"Invalid output destination ({flag}): must be a file path.")

        parent = dest.parent
        try:
            parent_stat = os.stat(parent)
        except OSError:
            raise OutputWriteError(
                f"Invalid output destination ({flag}): parent directory does not exist."
            ) from None
        if not stat.S_ISDIR(parent_stat.st_mode):
            raise OutputWriteError(
                f"Invalid output destination ({flag}): parent path is not a directory."
            )

        dest_exists = False
        try:
            dest_lstat = os.lstat(dest)
            dest_exists = True
        except FileNotFoundError:
            dest_lstat = None
        except OSError:
            raise OutputWriteError(
                f"Invalid output destination ({flag}): unable to inspect target."
            ) from None

        if dest_lstat is not None:
            if stat.S_ISLNK(dest_lstat.st_mode):
                raise OutputWriteError(
                    f"Invalid output destination ({flag}): symlink targets are forbidden."
                )
            if not stat.S_ISREG(dest_lstat.st_mode):
                raise OutputWriteError(
                    f"Invalid output destination ({flag}): target must be a regular file."
                )

        canonical_dest = os.path.join(os.path.realpath(parent), dest.name)

        if canonical_dest == canonical_input:
            raise OutputWriteError(
                f"Invalid output destination ({flag}): output path must not alias input file."
            )
        if dest_exists and input_path.exists():
            try:
                if os.path.samefile(dest, input_path):
                    raise OutputWriteError(
                        f"Invalid output destination ({flag}): output path must not alias input file."
                    )
            except OSError:
                pass

        if canonical_dest in seen_canonical:
            other_flag = seen_canonical[canonical_dest]
            raise OutputWriteError(
                f"Invalid output destination ({flag}): duplicates {other_flag}."
            )
        for other_flag, other_dest in seen_paths:
            if dest_exists and other_dest.exists():
                try:
                    if os.path.samefile(dest, other_dest):
                        raise OutputWriteError(
                            f"Invalid output destination ({flag}): duplicates {other_flag}."
                        )
                except OSError:
                    pass

        seen_canonical[canonical_dest] = flag
        seen_paths.append((flag, dest))


def write_output_files(
    outputs: Sequence[tuple[str, Path, str]],
    input_path: Path,
    *,
    replace_fn: Callable[[str | os.PathLike[str], str | os.PathLike[str]], None] = os.replace,
    stage_hook: Callable[[str, Path], None] | None = None,
) -> None:
    """Preflight, stage in private sibling temp files, and atomically replace each output."""
    if not outputs:
        return

    _preflight_destinations([(flag, path) for flag, path, _ in outputs], input_path)

    staged: list[tuple[str, Path, Path]] = []

    def cleanup_staged(items: Sequence[tuple[str, Path, Path]]) -> None:
        for _, _, tmp_path in items:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    # Phase 1: Stage all reports in unique private (0600) sibling temp files
    try:
        for flag, dest, content in outputs:
            if stage_hook is not None:
                stage_hook(flag, dest)
            fd, tmp_name = tempfile.mkstemp(
                dir=dest.parent,
                prefix=f".{dest.name}.",
                suffix=".tmp",
            )
            tmp_path = Path(tmp_name)
            staged.append((flag, dest, tmp_path))
            try:
                encoded = content.encode("utf-8")
                with os.fdopen(fd, "wb") as handle:
                    handle.write(encoded)
                    handle.flush()
                    os.fsync(handle.fileno())
            except Exception:
                raise
    except OutputWriteError:
        cleanup_staged(staged)
        raise
    except OSError:
        cleanup_staged(staged)
        raise OutputWriteError(
            "Failed while staging output report; existing destination files were preserved."
        ) from None

    # Phase 2: Replace each target atomically; report any partial replacement on failure
    replaced_flags: list[str] = []
    for idx, (flag, dest, tmp_path) in enumerate(staged):
        try:
            try:
                dest_lstat = os.lstat(dest)
            except FileNotFoundError:
                dest_lstat = None
            if dest_lstat is not None:
                if stat.S_ISLNK(dest_lstat.st_mode) or not stat.S_ISREG(dest_lstat.st_mode):
                    raise OSError("Destination changed to non-regular file before replacement.")
            replace_fn(tmp_path, dest)
            replaced_flags.append(flag)
        except OSError:
            cleanup_staged(staged[idx:])
            if replaced_flags:
                replaced_list = ", ".join(replaced_flags)
                raise OutputWriteError(
                    f"Failed to replace output ({flag}); partial replacement occurred "
                    f"({replaced_list} already replaced). Discard outputs from this run.",
                    replaced_flags=tuple(replaced_flags),
                ) from None
            raise OutputWriteError(
                f"Failed to replace output ({flag}); no destination files were replaced."
            ) from None


def _default_input_path() -> Path:
    return Path(__file__).resolve().parent / "example.json"


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Offline Reverse DCF valuation calculator (5-year implied revenue CAGR)."
    )
    parser.add_argument(
        "--input",
        type=str,
        default=None,
        help="Path to input JSON file (default: example.json next to model.py).",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="emit_json",
        help="Print structured JSON report to stdout instead of Markdown.",
    )
    parser.add_argument(
        "--out-json",
        type=str,
        default=None,
        help="Atomically write structured JSON report to this path.",
    )
    parser.add_argument(
        "--out-md",
        type=str,
        default=None,
        help="Atomically write Markdown report to this path.",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Exit with code 1 if status != 'solved' or data_completeness != 'complete'.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else 2
        return code

    input_path = Path(args.input) if args.input is not None else _default_input_path()

    try:
        payload = load_input_json(input_path)
    except InputParseError as exc:
        print(f"Error: {exc.sanitized_message}", file=sys.stderr)
        return 2

    report = evaluate_report(payload)
    json_text = render_json(report)
    md_text = render_markdown(report)

    outputs: list[tuple[str, Path, str]] = []
    if args.out_json is not None:
        outputs.append(("--out-json", Path(args.out_json), json_text))
    if args.out_md is not None:
        outputs.append(("--out-md", Path(args.out_md), md_text))

    try:
        write_output_files(outputs, input_path)
    except OutputWriteError as exc:
        print(f"Error: {exc.sanitized_message}", file=sys.stderr)
        return 2

    sys.stdout.write(json_text if args.emit_json else md_text)

    if args.strict and (
        report["status"] != "solved" or report["data_completeness"] != "complete"
    ):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
