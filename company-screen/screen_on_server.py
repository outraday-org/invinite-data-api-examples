"""Server-side company screen via `POST /v1/screen` for the same three conditions.

Answers the exact same screen as `own_screener.py`:
- Net margin (`ratio_net_margin_pct`) > 20%
- YoY revenue growth (`growth_total_revenue:yoy`) > 10%
- P/E (`closing_price_to_earnings_ratio`) < 25

When server-side screening (`POST /v1/screen`) is the better way:
- You have a few conditions, a sort, and need the top 20-200 matches (5 credits/page,
  no local file to store, no download, no update merge).
- Use bulk exports (`own_screener.py` / `client.load_bulk("metrics", ...)`) instead when
  you need custom formulas across columns, cross-sectional rankings over the entire
  universe, more than 30 columns at once, or historical point-in-time backtests.

Runs against the local offline stub by default (no API key, no production fallback).
Pass `--live` with `INVINITE_DATA_API_KEY` only when explicitly authorized.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any

import invinite_data_api as sdk

from py_screen import start_stub_subprocess

WHEN_SERVER_SCREEN_IS_BETTER = (
    "Use POST /v1/screen when a few filter conditions and a sort answer the question directly "
    "(5 credits per page up to 200 rows and 30 columns, zero local files or merges). "
    "Use bulk metrics exports (load_bulk) for custom multi-column formulas, full-universe "
    "rankings/percentiles, >30 columns, or point-in-time backtests."
)


def run_server_screen(
    base_url: str,
    *,
    api_key: str = "invd_local_stub",
    limit: int = 20,
    max_pages: int = 1,
) -> dict[str, Any]:
    """Run the 3-condition screen on the server via `POST /v1/screen`."""
    body = {
        "basis": "ttm",
        "where": {
            "and": [
                {"field": "ratio_net_margin_pct", "op": "gt", "value": 20},
                {"field": "growth_total_revenue:yoy", "op": "gt", "value": 10},
                {"field": "closing_price_to_earnings_ratio", "op": "lt", "value": 25},
                {"field": "closing_price_to_earnings_ratio", "op": "gt", "value": 0},
            ]
        },
        "columns": [
            "ratio_net_margin_pct",
            "growth_total_revenue:yoy",
            "closing_price_to_earnings_ratio",
        ],
        "sort": "-ratio_net_margin_pct",
    }

    config = sdk.Configuration(host=base_url, access_token=api_key)
    matches: list[dict[str, Any]] = []
    credits_charged = 0
    pages_fetched = 0
    cursor: str | None = None

    with sdk.ApiClient(config) as client:
        screen_api = sdk.ScreenApi(client)
        request_model = sdk.ScreenCompaniesRequest.from_dict(body)

        while pages_fetched < max_pages:
            resp = screen_api.screen_companies_with_http_info(
                screen_companies_request=request_model,
                limit=limit,
                cursor=cursor,
            )
            pages_fetched += 1
            headers = {k.lower(): v for k, v in (resp.headers or {}).items()}
            if "x-credits-charged" in headers:
                credits_charged += int(headers["x-credits-charged"])

            page = resp.data
            for row in page.data:
                matches.append(
                    {
                        "cik": str(row.company.cik).zfill(10),
                        "ticker": row.company.ticker,
                        "name": row.name,
                        "ratio_net_margin_pct": row.values.get("ratio_net_margin_pct"),
                        "growth_total_revenue:yoy": row.values.get("growth_total_revenue:yoy"),
                        "closing_price_to_earnings_ratio": row.values.get("closing_price_to_earnings_ratio"),
                    }
                )
            if not page.has_more or not page.next_cursor:
                break
            cursor = page.next_cursor

    return {
        "when_better": WHEN_SERVER_SCREEN_IS_BETTER,
        "pages_fetched": pages_fetched,
        "credits": credits_charged,
        "top_matches": matches[:20],
    }


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Server-side screen via POST /v1/screen.")
    parser.add_argument("--live", action="store_true", help="Call the live API (requires INVINITE_DATA_API_KEY).")
    parser.add_argument("--limit", type=int, default=20, help="Page size (default 20).")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = _parse_args(argv)
    if args.live:
        api_key = os.environ.get("INVINITE_DATA_API_KEY")
        base_url = os.environ.get("INVINITE_DATA_API_BASE_URL", "https://api.data.invinite.com")
        if not api_key:
            print("Error: --live requires INVINITE_DATA_API_KEY (no key fallback).", file=sys.stderr)
            sys.exit(1)
        summary = run_server_screen(base_url, api_key=api_key, limit=args.limit)
        print(json.dumps({"mode": "live", **summary}, indent=2))
        return

    proc, stub_url = start_stub_subprocess()
    try:
        summary = run_server_screen(stub_url, limit=args.limit)
        print(json.dumps({"mode": "stub", **summary}, indent=2))
    finally:
        if proc.stdout is not None:
            proc.stdout.close()
        proc.terminate()
        proc.wait(timeout=5)


if __name__ == "__main__":
    main()
