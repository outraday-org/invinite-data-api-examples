"""Raw XBRL facts and footnote diffs with the Invinite Python SDK (`invinite-data-api`).

Fetches:
  1. A treasury company's Bitcoin holdings over time (`us-gaap:CryptoAssetFairValue`, MSTR)
     via `XBRLApi.list_xbrl_facts`.
  2. Its latest debt footnote disclosure via `XBRLApi.list_notes` (`topic="debt"`) and
     what changed versus the prior period via `XBRLApi.get_note_diff`. If notes pagination
     is truncated, the latest note is unknown and the diff is skipped.

Usage:
  # Live (requires INVINITE_DATA_API_KEY):
  python3 raw_xbrl.py --company MSTR

  # Offline smoke test against a local stub server (no API key or network required):
  python3 raw_xbrl.py --offline
"""

from __future__ import annotations

import argparse
import http.server
import json
import os
import sys
import threading
from datetime import date
from typing import Any
from urllib.parse import urlparse

import invinite_data_api as sdk
from invinite_data_api.errors import as_api_error

DEFAULT_BASE_URL = "https://api.data.invinite.com"
DEFAULT_COMPANY = "MSTR"
BITCOIN_CONCEPT = "us-gaap:CryptoAssetFairValue"
# At one credit per page plus the optional diff, spend at most 2 * max_pages + 1.
DEFAULT_MAX_PAGES = 5
DEFAULT_PAGE_LIMIT = 50

OFFLINE_FIXTURES: dict[str, dict[str, Any]] = {
    "/v1/xbrl/facts": {
        "data": [
            {
                "concept": BITCOIN_CONCEPT,
                "label": "Crypto Asset, Fair Value",
                "is_custom": False,
                "value": 23909000000.0,
                "value_text": "23909000000",
                "text": None,
                "language": None,
                "unit": "USD",
                "decimals": -6,
                "is_exact": True,
                "period_start": None,
                "period_end": None,
                "instant": "2024-12-31",
                "duration": "instant",
                "dimensions": [],
                "accession": "0000950170-25-021814",
                "form": "10-K",
                "filing_date": "2025-02-18",
            },
            {
                "concept": BITCOIN_CONCEPT,
                "label": "Crypto Asset, Fair Value",
                "is_custom": False,
                "value": 43546000000.0,
                "value_text": "43546000000",
                "text": None,
                "language": None,
                "unit": "USD",
                "decimals": -6,
                "is_exact": True,
                "period_start": None,
                "period_end": None,
                "instant": "2025-03-31",
                "duration": "instant",
                "dimensions": [],
                "accession": "0000950170-25-061234",
                "form": "10-Q",
                "filing_date": "2025-05-05",
            },
        ],
        "has_more": False,
        "next_cursor": None,
        "meta": {
            "coverage": {"state": "complete"},
            "basis": "as_filed",
        },
    },
    "/v1/notes": {
        "data": [
            {
                "note_id": "0000950170-25-061234_a1b2c3d4e5f6",
                "language": "en-US",
                "topics": ["debt"],
                "level": "note",
                "title": "Note 6 — Long-Term Debt",
                "concept": "us-gaap:DebtDisclosureTextBlock",
                "is_custom": False,
                "period_end": "2025-03-31",
                "accession": "0000950170-25-061234",
                "form": "10-Q",
                "filing_date": "2025-05-05",
                "characters": 18420,
            }
        ],
        "has_more": False,
        "next_cursor": None,
        "meta": {
            "coverage": {"state": "complete"},
        },
    },
    "/v1/notes/0000950170-25-061234_a1b2c3d4e5f6/diff": {
        "note": {
            "note_id": "0000950170-25-061234_a1b2c3d4e5f6",
            "language": "en-US",
            "topics": ["debt"],
            "level": "note",
            "title": "Note 6 — Long-Term Debt",
            "concept": "us-gaap:DebtDisclosureTextBlock",
            "is_custom": False,
            "period_end": "2025-03-31",
            "accession": "0000950170-25-061234",
            "form": "10-Q",
            "filing_date": "2025-05-05",
            "characters": 18420,
        },
        "against": {
            "note_id": "0000950170-24-051234_112233445566",
            "language": "en-US",
            "topics": ["debt"],
            "level": "note",
            "title": "Note 6 — Long-Term Debt",
            "concept": "us-gaap:DebtDisclosureTextBlock",
            "is_custom": False,
            "period_end": "2024-03-31",
            "accession": "0000950170-24-051234",
            "form": "10-Q",
            "filing_date": "2024-05-01",
            "characters": 15210,
        },
        "summary": {
            "added": 1,
            "removed": 0,
            "changed": 1,
            "unchanged": 14,
        },
        "changes": [
            {
                "op": "added",
                "numbers_only": False,
                "before": None,
                "after": "In February 2025, the Company issued $2.0 billion "
                "aggregate principal amount of 0% Convertible Senior Notes due 2030.",
            },
            {
                "op": "changed",
                "numbers_only": True,
                "before": "| Total long-term debt | $3,570,000 |",
                "after": "| Total long-term debt | $8,220,000 |",
            },
        ],
    },
}


class OfflineStubHandler(http.server.BaseHTTPRequestHandler):
    """Serve example responses without contacting the live API."""

    def lookup(self, path: str) -> dict[str, Any] | None:
        """Return the fixture for a request path."""
        return OFFLINE_FIXTURES.get(path)

    def do_GET(self) -> None:
        """Serve one JSON fixture or a not-found problem."""
        path = urlparse(self.path).path
        payload = self.lookup(path)
        if payload is None:
            self.send_response(404)
            self.send_header("Content-Type", "application/problem+json")
            self.end_headers()
            problem = {"code": "not_found", "detail": f"No stub for {path}"}
            self.wfile.write(json.dumps(problem).encode("utf-8"))
            return
        body = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return


def _note_recency_key(note: Any) -> tuple[str, str, str, str]:
    """Pick the latest filing, breaking ties by period end, accession, then note ID."""
    return (
        str(note.filing_date or ""),
        str(note.period_end or ""),
        str(note.accession or ""),
        str(note.note_id or ""),
    )


def run_example(
    base_url: str,
    api_key: str,
    *,
    company: str,
    concept: str,
    as_of: str | date | None = None,
    max_pages: int = DEFAULT_MAX_PAGES,
    page_limit: int = DEFAULT_PAGE_LIMIT,
) -> dict[str, Any]:
    """Fetch bounded fact and note pages, diffing only a known latest debt note."""
    if isinstance(as_of, str):
        as_of = date.fromisoformat(as_of)
    if max_pages < 1:
        raise ValueError("max_pages must be >= 1")
    if page_limit < 1:
        raise ValueError("page_limit must be >= 1")

    config = sdk.Configuration(host=base_url, access_token=api_key)
    with sdk.ApiClient(config) as client:
        xbrl = sdk.XBRLApi(client)

        # Bounded multi-page traversal for XBRL facts (1 credit per page, capped at max_pages).
        facts: list[dict[str, Any]] = []
        facts_pages = 0
        facts_cursor: str | None = None
        while facts_pages < max_pages:
            facts_resp = xbrl.list_xbrl_facts(
                company=company,
                concept=concept,
                select="latest",
                as_of=as_of,
                limit=page_limit,
                cursor=facts_cursor,
            )
            facts_pages += 1
            for row in facts_resp.data or []:
                period = row.instant or row.period_end
                facts.append(
                    {
                        "period": str(period) if period else None,
                        "value": row.value,
                        "value_text": row.value_text,
                        "unit": row.unit,
                        "form": row.form,
                        "filing_date": str(row.filing_date) if row.filing_date else None,
                    }
                )
            if facts_resp.has_more and facts_resp.next_cursor:
                facts_cursor = facts_resp.next_cursor
            else:
                facts_cursor = None
                break

        # Notes arrive oldest first, so only a complete scan identifies the latest note.
        notes: list[Any] = []
        notes_pages = 0
        notes_cursor: str | None = None
        notes_truncated = False
        while notes_pages < max_pages:
            notes_resp = xbrl.list_notes(
                company=company,
                topic="debt",
                as_of=as_of,
                limit=page_limit,
                cursor=notes_cursor,
            )
            notes_pages += 1
            notes.extend(notes_resp.data or [])
            notes_truncated = notes_resp.has_more
            if not notes_truncated or not notes_resp.next_cursor:
                break
            notes_cursor = notes_resp.next_cursor

        diff_summary: dict[str, Any] | None = None
        diff_changes: list[dict[str, Any]] = []
        latest_note_id: str | None = None
        diff_calls = 0

        if notes and not notes_truncated:
            latest_note = max(notes, key=_note_recency_key)
            latest_note_id = latest_note.note_id
            diff_resp = xbrl.get_note_diff(note_id=latest_note_id)
            diff_calls = 1
            if diff_resp.summary is not None:
                diff_summary = diff_resp.summary.to_dict()
            for change in (diff_resp.changes or [])[:10]:
                diff_changes.append(change.to_dict())

        return {
            "company": company,
            "concept": concept,
            "facts": facts,
            "latest_debt_note_id": latest_note_id,
            "debt_note_diff_summary": diff_summary,
            "debt_note_diff_changes": diff_changes,
            "pagination": {
                "max_pages": max_pages,
                "facts_pages": facts_pages,
                "facts_truncated": facts_cursor is not None,
                "notes_pages": notes_pages,
                "notes_truncated": notes_truncated,
                "estimated_credits": facts_pages + notes_pages + diff_calls,
            },
        }


def main(argv: list[str] | None = None) -> int:
    """Run the live or offline example and emit a JSON result."""
    parser = argparse.ArgumentParser(
        description="Fetch raw XBRL Bitcoin holdings and debt note diffs.",
    )
    parser.add_argument("--company", default=DEFAULT_COMPANY, help="Ticker or CIK (default: MSTR)")
    parser.add_argument("--concept", default=BITCOIN_CONCEPT, help="Prefixed XBRL concept")
    parser.add_argument(
        "--as-of",
        type=date.fromisoformat,
        default=None,
        help="Optional YYYY-MM-DD point-in-time cutoff",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=DEFAULT_MAX_PAGES,
        help=f"Maximum pages per endpoint (default: {DEFAULT_MAX_PAGES}, 1 credit/page)",
    )
    parser.add_argument(
        "--base-url",
        default=os.environ.get("INVINITE_DATA_API_BASE_URL", DEFAULT_BASE_URL),
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Run against the built-in local stub server",
    )
    args = parser.parse_args(argv)

    server: http.server.ThreadingHTTPServer | None = None
    try:
        if args.offline:
            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), OfflineStubHandler)
            port = server.server_address[1]
            threading.Thread(target=server.serve_forever, daemon=True).start()
            base_url = f"http://127.0.0.1:{port}"
            api_key = "invd_offline_stub"
        else:
            base_url = args.base_url.rstrip("/")
            api_key = os.environ.get("INVINITE_DATA_API_KEY", "").strip()
            if not api_key:
                print(
                    "Set INVINITE_DATA_API_KEY or pass --offline for the local stub.",
                    file=sys.stderr,
                )
                return 2

        result = run_example(
            base_url,
            api_key,
            company=args.company,
            concept=args.concept,
            as_of=args.as_of,
            max_pages=args.max_pages,
        )
        print(json.dumps(result, indent=2))
        return 0
    except sdk.ApiException as err:
        problem = as_api_error(err)
        if problem is not None:
            print(f"API error {problem.status} ({problem.code}): {problem.detail}", file=sys.stderr)
        else:
            print(f"API error: {err}", file=sys.stderr)
        return 1
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    raise SystemExit(main())
