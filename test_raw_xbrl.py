"""Unit tests for raw_xbrl.py bounded multi-page traversal and newest-note selection (FU4591)."""

from __future__ import annotations

import http.server
import json
import threading
from datetime import date
from typing import Any
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

import pytest

import raw_xbrl


def _fact_row(instant: str, value: float, accession: str, filing_date: str) -> dict[str, Any]:
    return {
        **raw_xbrl.OFFLINE_FIXTURES["/v1/xbrl/facts"]["data"][1],
        "value": value,
        "value_text": str(int(value)),
        "instant": instant,
        "duration": "instant",
        "dimensions": [],
        "accession": accession,
        "form": "10-Q",
        "filing_date": filing_date,
    }


def _note_row(note_id: str, period_end: str, accession: str, filing_date: str) -> dict[str, Any]:
    return {
        **raw_xbrl.OFFLINE_FIXTURES["/v1/notes"]["data"][0],
        "note_id": note_id,
        "period_end": period_end,
        "accession": accession,
        "form": "10-Q",
        "filing_date": filing_date,
        "characters": 12000,
    }


def _start_stub(
    routes: dict[tuple[str, str | None], dict[str, Any]],
) -> tuple[http.server.ThreadingHTTPServer, str, list[tuple[str, str | None]]]:
    calls: list[tuple[str, str | None]] = []

    class Handler(raw_xbrl.OfflineStubHandler):
        """Record page requests and resolve fixtures by path and cursor."""

        def lookup(self, path: str) -> dict[str, Any] | None:
            cursor = parse_qs(urlparse(self.path).query).get("cursor", [None])[0]
            calls.append((path, cursor))
            return routes.get((path, cursor))

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}", calls


def test_multipage_facts_and_newest_debt_note_across_pages() -> None:
    """Traverses multiple pages of facts and notes and picks the NEWEST debt note (not oldest)."""
    oldest_note = _note_row(
        "0000950170-23-010001_aaaaaaaaaaaa",
        "2023-03-31",
        "0000950170-23-010001",
        "2023-05-01",
    )
    mid_note = _note_row(
        "0000950170-24-020002_bbbbbbbbbbbb",
        "2024-03-31",
        "0000950170-24-020002",
        "2024-05-02",
    )
    newest_note_tie_a = _note_row(
        "0000950170-25-061234_111111111111", "2025-03-31", "0000950170-25-061234", "2025-05-05"
    )
    newest_note_tie_b = _note_row(
        "0000950170-25-061235_222222222222", "2025-03-31", "0000950170-25-061235", "2025-05-05"
    )

    routes: dict[tuple[str, str | None], dict[str, Any]] = {
        ("/v1/xbrl/facts", None): {
            "data": [_fact_row("2024-12-31", 23909000000.0, "0000950170-25-021814", "2025-02-18")],
            "has_more": True,
            "next_cursor": "facts-p2",
            "meta": {"coverage": {"state": "complete"}},
        },
        ("/v1/xbrl/facts", "facts-p2"): {
            "data": [_fact_row("2025-03-31", 43546000000.0, "0000950170-25-061234", "2025-05-05")],
            "has_more": False,
            "next_cursor": None,
            "meta": {"coverage": {"state": "complete"}},
        },
        # Oldest first; page two has the newest notes, tied by date but not accession.
        ("/v1/notes", None): {
            "data": [oldest_note, mid_note],
            "has_more": True,
            "next_cursor": "notes-p2",
            "meta": {"coverage": {"state": "complete"}},
        },
        ("/v1/notes", "notes-p2"): {
            "data": [newest_note_tie_a, newest_note_tie_b],
            "has_more": False,
            "next_cursor": None,
            "meta": {"coverage": {"state": "complete"}},
        },
        (f"/v1/notes/{newest_note_tie_b['note_id']}/diff", None): {
            "note": newest_note_tie_b,
            "against": mid_note,
            "summary": {"added": 2, "removed": 0, "changed": 1, "unchanged": 9},
            "changes": [
                {
                    "op": "added",
                    "numbers_only": False,
                    "before": None,
                    "after": "New 2030 convertible notes.",
                }
            ],
        },
    }

    server, base_url, calls = _start_stub(routes)
    try:
        result = raw_xbrl.run_example(
            base_url,
            "invd_test_key",
            company="MSTR",
            concept=raw_xbrl.BITCOIN_CONCEPT,
            max_pages=5,
        )
    finally:
        server.shutdown()
        server.server_close()

    assert [f["period"] for f in result["facts"]] == ["2024-12-31", "2025-03-31"]
    assert result["latest_debt_note_id"] == newest_note_tie_b["note_id"]
    assert result["debt_note_diff_summary"] == {
        "added": 2,
        "removed": 0,
        "changed": 1,
        "unchanged": 9,
    }
    assert result["pagination"] == {
        "max_pages": 5,
        "facts_pages": 2,
        "facts_truncated": False,
        "notes_pages": 2,
        "notes_truncated": False,
        "estimated_credits": 5,
    }
    assert calls == [
        ("/v1/xbrl/facts", None),
        ("/v1/xbrl/facts", "facts-p2"),
        ("/v1/notes", None),
        ("/v1/notes", "notes-p2"),
        (f"/v1/notes/{newest_note_tie_b['note_id']}/diff", None),
    ]


@pytest.mark.parametrize("notes_truncated", [True, False])
def test_max_pages_bounds_credit_spend_and_flags_truncation(notes_truncated: bool) -> None:
    """Stops cleanly at max_pages even when has_more stays True, bounding credit cost."""
    note_p1 = _note_row(
        "0000950170-24-010001_111111111111",
        "2024-03-31",
        "0000950170-24-010001",
        "2024-05-01",
    )
    note_p2 = _note_row(
        "0000950170-25-010002_222222222222",
        "2025-03-31",
        "0000950170-25-010002",
        "2025-05-01",
    )

    routes: dict[tuple[str, str | None], dict[str, Any]] = {
        ("/v1/xbrl/facts", None): {
            "data": [_fact_row("2024-03-31", 100.0, "0000950170-24-010001", "2024-05-01")],
            "has_more": True,
            "next_cursor": "f2",
            "meta": {"coverage": {"state": "complete"}},
        },
        ("/v1/xbrl/facts", "f2"): {
            "data": [_fact_row("2025-03-31", 200.0, "0000950170-25-010002", "2025-05-01")],
            "has_more": True,
            "next_cursor": "f3",
            "meta": {"coverage": {"state": "complete"}},
        },
        ("/v1/notes", None): {
            "data": [note_p1],
            "has_more": True,
            "next_cursor": "n2",
            "meta": {"coverage": {"state": "complete"}},
        },
        ("/v1/notes", "n2"): {
            "data": [note_p2],
            "has_more": notes_truncated,
            "next_cursor": "n3" if notes_truncated else None,
            "meta": {"coverage": {"state": "complete"}},
        },
        (f"/v1/notes/{note_p2['note_id']}/diff", None): {
            "note": note_p2,
            "against": note_p1,
            "summary": {"added": 1, "removed": 0, "changed": 0, "unchanged": 5},
            "changes": [],
        },
    }

    server, base_url, calls = _start_stub(routes)
    try:
        result = raw_xbrl.run_example(
            base_url,
            "invd_test_key",
            company="MSTR",
            concept=raw_xbrl.BITCOIN_CONCEPT,
            max_pages=2,
        )
    finally:
        server.shutdown()
        server.server_close()

    assert len(result["facts"]) == 2
    diff_path = f"/v1/notes/{note_p2['note_id']}/diff"
    if notes_truncated:
        assert result["latest_debt_note_id"] is None
        assert result["debt_note_diff_summary"] is None
        assert isinstance(result["debt_note_diff_changes"], list)
        assert not result["debt_note_diff_changes"]
    else:
        assert result["latest_debt_note_id"] == note_p2["note_id"]
        assert result["debt_note_diff_summary"] == routes[(diff_path, None)]["summary"]
    diff_calls = [path for path, _ in calls if path.endswith("/diff")]
    assert diff_calls == ([] if notes_truncated else [diff_path])
    assert result["pagination"] == {
        "max_pages": 2,
        "facts_pages": 2,
        "facts_truncated": True,
        "notes_pages": 2,
        "notes_truncated": notes_truncated,
        "estimated_credits": 4 if notes_truncated else 5,
    }
    assert ("/v1/xbrl/facts", "f3") not in calls
    assert ("/v1/notes", "n3") not in calls


@pytest.mark.parametrize("cutoff", ["2025-05-05", None])
def test_as_of_reaches_both_lists_as_date(cutoff: str | None) -> None:
    """Check the arguments before SDK coercion and the query sent to the offline server."""
    queries: dict[str, list[str]] = {}
    handler = raw_xbrl.OfflineStubHandler
    original_lookup = handler.lookup

    def record_lookup(request: raw_xbrl.OfflineStubHandler, path: str) -> dict[str, Any] | None:
        parsed = urlparse(request.path)
        queries[parsed.path] = parse_qs(parsed.query).get("as_of", [])
        return original_lookup(request, path)

    api = raw_xbrl.sdk.XBRLApi
    with (
        patch.object(handler, "lookup", record_lookup),
        patch.object(api, "list_notes", autospec=True, side_effect=api.list_notes) as notes,
        patch.object(
            api,
            "list_xbrl_facts",
            autospec=True,
            side_effect=api.list_xbrl_facts,
        ) as facts,
    ):
        assert raw_xbrl.main(["--offline"] + (["--as-of", cutoff] if cutoff else [])) == 0
    for method, path in ((notes, "/v1/notes"), (facts, "/v1/xbrl/facts")):
        assert method.call_args.kwargs["as_of"] == (date(2025, 5, 5) if cutoff else None)
        assert queries[path] == ([cutoff] if cutoff else [])


def test_offline_cli_smoke(capsys: pytest.CaptureFixture[str]) -> None:
    """Built-in --offline smoke test runs cleanly and prints bounded pagination metadata."""
    rc = raw_xbrl.main(["--offline"])
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["latest_debt_note_id"] == "0000950170-25-061234_a1b2c3d4e5f6"
    assert payload["pagination"]["estimated_credits"] == 3
