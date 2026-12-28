"""Local company screener powered by `client.load_bulk("metrics", ...)`.

Demonstrates:
1. Loading the latest Screener metrics table in one SDK call (API key from env).
2. Filtering locally in pandas (net margin > 20%, revenue growth > 10%, P/E < 25)
   and printing the top 20 companies, keeping 10-digit CIKs as strings.
3. Explicitly refreshing (`max_age=0`) to fetch only changed/removed rows via
   `update_of` (`df.attrs["invd"]["kind"] == "update"`), printing rows changed and credits.
4. Repeating the screen for a historical `as_of` date on a distinct file path
   without P/E (valuation fields are latest-close only and have no history).
5. Honoring a `max_credits` ceiling after polling without charging or downloading.

Runs against the local offline stub by default (no API key, no production fallback).
Pass `--live` with `INVINITE_DATA_API_KEY` only when explicitly authorized.
Never prints signed download URLs.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any

import invinite_data_api as sdk
import pandas as pd
from invinite_data_api.bulk_load import BulkLoadLimitError

from py_screen import start_stub_subprocess

LATEST_COLUMNS = [
    "ratio_net_margin_pct",
    "growth_total_revenue:yoy",
    "closing_price_to_earnings_ratio",
]

# Price-based valuation fields (like closing_price_to_earnings_ratio) exist only for
# today's latest close and have no historical snapshots in company_screen_history.
HISTORY_COLUMNS = [
    "ratio_net_margin_pct",
    "growth_total_revenue:yoy",
]

DEFAULT_AS_OF = "2026-03-31"
DEFAULT_MAX_CREDITS = 500
TOP_N = 20


def _ensure_string_cik(df: pd.DataFrame) -> pd.DataFrame:
    """Ensure `cik` stays a 10-digit zero-padded string (never coerced to int)."""
    if "cik" in df.columns:
        df["cik"] = df["cik"].astype("string").str.zfill(10)
    return df


def filter_latest(df: pd.DataFrame, *, top_n: int = TOP_N) -> pd.DataFrame:
    """Filter for net margin > 20%, YoY revenue growth > 10%, and 0 < P/E < 25."""
    df = _ensure_string_cik(df.copy())
    margin = pd.to_numeric(df["ratio_net_margin_pct"], errors="coerce")
    growth = pd.to_numeric(df["growth_total_revenue:yoy"], errors="coerce")
    pe = pd.to_numeric(df["closing_price_to_earnings_ratio"], errors="coerce")

    mask = (margin > 20.0) & (growth > 10.0) & (pe > 0.0) & (pe < 25.0)
    matched = df.loc[mask].copy()
    matched["_sort_margin"] = margin.loc[mask]
    matched = matched.sort_values(["_sort_margin", "cik"], ascending=[False, True]).drop(columns=["_sort_margin"])
    return matched.head(top_n)


def filter_historical(df: pd.DataFrame, *, top_n: int = TOP_N) -> pd.DataFrame:
    """Filter historical snapshot for net margin > 20% and YoY revenue growth > 10% (no P/E)."""
    df = _ensure_string_cik(df.copy())
    margin = pd.to_numeric(df["ratio_net_margin_pct"], errors="coerce")
    growth = pd.to_numeric(df["growth_total_revenue:yoy"], errors="coerce")

    mask = (margin > 20.0) & (growth > 10.0)
    matched = df.loc[mask].copy()
    matched["_sort_margin"] = margin.loc[mask]
    matched = matched.sort_values(["_sort_margin", "cik"], ascending=[False, True]).drop(columns=["_sort_margin"])
    return matched.head(top_n)


def _format_top_rows(df: pd.DataFrame, metric_cols: list[str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for _, row in df.iterrows():
        entry: dict[str, Any] = {
            "cik": str(row["cik"]),
            "ticker": str(row["ticker"]) if pd.notna(row.get("ticker")) else None,
            "name": str(row["name"]) if pd.notna(row.get("name")) else None,
        }
        for col in metric_cols:
            val = row.get(col)
            entry[col] = None if pd.isna(val) else float(val)
        rows.append(entry)
    return rows


def load_latest_screen(
    client: sdk.ApiClient,
    *,
    path: Path,
    max_age: float | None = 3600,
    max_credits: int | None = DEFAULT_MAX_CREDITS,
    poll_interval: float = 0.05,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Load (or incrementally refresh) today's Screener metrics via `client.load_bulk`."""
    df = client.load_bulk(
        "metrics",
        path=path,
        columns=LATEST_COLUMNS,
        basis="ttm",
        format="csv",
        max_age=max_age,
        max_credits=max_credits,
        poll_interval=poll_interval,
    )
    df = _ensure_string_cik(df)
    top = filter_latest(df)
    return df, top


def load_historical_screen(
    client: sdk.ApiClient,
    *,
    path: Path,
    as_of: str = DEFAULT_AS_OF,
    max_credits: int | None = DEFAULT_MAX_CREDITS,
    poll_interval: float = 0.05,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Load a historical `as_of` snapshot on its own path without P/E (no valuation history)."""
    df = client.load_bulk(
        "metrics",
        path=path,
        columns=HISTORY_COLUMNS,
        basis="ttm",
        as_of=as_of,
        format="csv",
        max_credits=max_credits,
        poll_interval=poll_interval,
    )
    df = _ensure_string_cik(df)
    top = filter_historical(df)
    return df, top


def run_own_screener(
    base_url: str,
    *,
    api_key: str = "invd_local_stub",
    data_dir: Path,
    as_of: str = DEFAULT_AS_OF,
    max_credits: int | None = DEFAULT_MAX_CREDITS,
    do_refresh: bool = True,
    poll_interval: float = 0.05,
) -> dict[str, Any]:
    """Run initial latest load, explicit refresh (`max_age=0`), and historical `as_of` screen."""
    # Always use distinct paths for latest (updatable with sidecar) vs historical snapshots.
    latest_path = data_dir / "metrics_latest.csv"
    history_path = data_dir / f"metrics_as_of_{as_of}.csv"

    config = sdk.Configuration(host=base_url, access_token=api_key)
    with sdk.ApiClient(config) as client:
        df_initial, top_initial = load_latest_screen(
            client,
            path=latest_path,
            max_age=3600,
            max_credits=max_credits,
            poll_interval=poll_interval,
        )
        initial_meta = dict(df_initial.attrs["invd"])

        refresh_summary: dict[str, Any] | None = None
        if do_refresh:
            # Explicit refresh: max_age=0 bypasses the freshness cache and requests `update_of`.
            df_refreshed, top_refreshed = load_latest_screen(
                client,
                path=latest_path,
                max_age=0,
                max_credits=max_credits,
                poll_interval=poll_interval,
            )
            refreshed_meta = dict(df_refreshed.attrs["invd"])
            refresh_summary = {
                "kind": refreshed_meta["kind"],
                "changed_rows": refreshed_meta["changed_rows"],
                "removed_rows": refreshed_meta["removed_rows"],
                "credits": refreshed_meta["credits"],
                "total_rows": len(df_refreshed),
                "top_matches": _format_top_rows(top_refreshed, LATEST_COLUMNS),
            }

        df_hist, top_hist = load_historical_screen(
            client,
            path=history_path,
            as_of=as_of,
            max_credits=max_credits,
            poll_interval=poll_interval,
        )
        hist_meta = dict(df_hist.attrs["invd"])

    total_credits = int(initial_meta["credits"]) + int(hist_meta["credits"])
    if refresh_summary is not None:
        total_credits += int(refresh_summary["credits"])

    return {
        "initial": {
            "kind": initial_meta["kind"],
            "changed_rows": initial_meta["changed_rows"],
            "removed_rows": initial_meta["removed_rows"],
            "credits": initial_meta["credits"],
            "total_rows": len(df_initial),
            "top_matches": _format_top_rows(top_initial, LATEST_COLUMNS),
        },
        "refresh": refresh_summary,
        "historical": {
            "as_of": as_of,
            "path_distinct_from_latest": str(history_path) != str(latest_path),
            "omitted_fields": ["closing_price_to_earnings_ratio"],
            "why_no_pe": (
                "Price-based valuation fields (closing_price_to_earnings_ratio) exist only for today's "
                "latest close and have no historical snapshots in company_screen_history."
            ),
            "kind": hist_meta["kind"],
            "credits": hist_meta["credits"],
            "total_rows": len(df_hist),
            "top_matches": _format_top_rows(top_hist, HISTORY_COLUMNS),
        },
        "total_credits": total_credits,
    }


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Local company screener using client.load_bulk('metrics', ...).")
    parser.add_argument("--live", action="store_true", help="Call the live API (requires INVINITE_DATA_API_KEY).")
    parser.add_argument("--data-dir", type=Path, default=None, help="Directory for cached bulk CSV + sidecar files.")
    parser.add_argument("--as-of", default=DEFAULT_AS_OF, help="Historical point-in-time date (YYYY-MM-DD).")
    parser.add_argument(
        "--max-credits",
        type=int,
        default=DEFAULT_MAX_CREDITS,
        help="Maximum credits allowed per export (honored after polling).",
    )
    parser.add_argument("--no-refresh", action="store_true", help="Skip the explicit max_age=0 refresh step.")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = _parse_args(argv)
    if args.live:
        api_key = os.environ.get("INVINITE_DATA_API_KEY")
        base_url = os.environ.get("INVINITE_DATA_API_BASE_URL", "https://api.data.invinite.com")
        if not api_key:
            print("Error: --live requires INVINITE_DATA_API_KEY (no key fallback).", file=sys.stderr)
            sys.exit(1)
        data_dir = args.data_dir or Path(tempfile.mkdtemp(prefix="invinite_screener_"))
        try:
            summary = run_own_screener(
                base_url,
                api_key=api_key,
                data_dir=data_dir,
                as_of=args.as_of,
                max_credits=args.max_credits,
                do_refresh=not args.no_refresh,
                poll_interval=1.0,
            )
        except BulkLoadLimitError as exc:
            print(f"Refused before download (max_credits ceiling): {exc}", file=sys.stderr)
            sys.exit(2)
        print(json.dumps({"mode": "live", **summary}, indent=2))
        return

    proc, stub_url = start_stub_subprocess()
    try:
        with tempfile.TemporaryDirectory(prefix="invinite_screener_stub_") as tmp:
            data_dir = args.data_dir or Path(tmp)
            summary = run_own_screener(
                stub_url,
                data_dir=data_dir,
                as_of=args.as_of,
                max_credits=args.max_credits,
                do_refresh=not args.no_refresh,
            )
        print(json.dumps({"mode": "stub", **summary}, indent=2))
    finally:
        if proc.stdout is not None:
            proc.stdout.close()
        proc.terminate()
        proc.wait(timeout=5)


if __name__ == "__main__":
    main()
