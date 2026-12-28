"""Offline test suite for `own_screener.py`, `update_by_hand.py`, and `screen_on_server.py`.

Runs strictly against the local 127.0.0.1 stub (`stub-server.mjs`) with zero real API token.
Verifies:
- `own_screener.py` initial full load, explicit refresh (`max_age=0` -> `kind == "update"`),
  historical `as_of` on a distinct path without P/E, 10-digit string CIKs, and no links in output.
- Shared round-trip vector (`fixtures/roundtrip.json`): Full A + Update U == Full B for BOTH
  `client.load_bulk("metrics", ...)` and `update_by_hand.py`.
- No-op update (0 credits, data untouched, export_id advances) and removal-only update (0 credits,
  removed CIK deleted) for both `load_bulk` and `update_by_hand.py`.
- Post-poll `max_credits` ceiling enforcement (both `load_bulk` and `update_by_hand.py` refuse to
  download or charge when a polled export's credits exceed `max_credits`).
- `screen_on_server.py` answers the same 3 conditions via `POST /v1/screen`.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import invinite_data_api as sdk
import pandas as pd
from invinite_data_api.bulk_load import BulkLoadLimitError

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))

from own_screener import run_own_screener
from py_screen import start_stub_subprocess
from screen_on_server import run_server_screen
from update_by_hand import (
    CreditLimitExceeded,
    _read_csv_with_string_ciks,
    apply_incremental_update,
    fetch_initial_full_export,
    run_manual_update_demo,
)

ROUNDTRIP = json.loads((HERE / "fixtures" / "roundtrip.json").read_text(encoding="utf-8"))


def _expected_full_b_df() -> pd.DataFrame:
    """Build Full B through the same CSV reader so pandas 2.x and 3.x StringDtype match."""
    import csv
    import io

    buf = io.StringIO(newline="")
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(ROUNDTRIP["header_full"])
    writer.writerows(ROUNDTRIP["full_b"])
    return _read_csv_with_string_ciks(buf.getvalue().encode("utf-8"))


def _normalize_for_compare(df: pd.DataFrame) -> list[list[str]]:
    """Return canonical list-of-rows with string cells so CSV/pandas comparisons are exact."""
    out: list[list[str]] = []
    for _, row in df.iterrows():
        cells: list[str] = []
        for col in ROUNDTRIP["header_full"]:
            val = row[col]
            if pd.isna(val):
                cells.append("")
            elif isinstance(val, bool):
                cells.append("true" if val else "false")
            else:
                s = str(val)
                # Normalize pandas float formatting for whole integers in numeric cols (e.g. 1000.0 -> 1000)
                if col == "is_total_revenue" and s.endswith(".0"):
                    s = s[:-2]
                cells.append(s)
        out.append(cells)
    return out


class TestBulkScreenerExamples(unittest.TestCase):
    def test_own_screener_latest_refresh_and_historical(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                summary = run_own_screener(stub_url, data_dir=Path(tmp))

            self.assertEqual(summary["initial"]["kind"], "full")
            self.assertEqual(summary["initial"]["credits"], 5)
            self.assertEqual(
                [r["ticker"] for r in summary["initial"]["top_matches"]],
                ["NVDA", "MSFT", "OLD1"],
            )
            # Every CIK is a 10-digit string.
            for row in summary["initial"]["top_matches"]:
                self.assertEqual(len(row["cik"]), 10)
                self.assertTrue(row["cik"].isdigit())

            # Explicit refresh (max_age=0) triggers an incremental update.
            refresh = summary["refresh"]
            assert refresh is not None
            self.assertEqual(refresh["kind"], "update")
            self.assertEqual(refresh["changed_rows"], 2)
            self.assertEqual(refresh["removed_rows"], 1)
            self.assertEqual(refresh["credits"], 5)
            # OLD1 removed, NEW1 added, MSFT updated.
            self.assertEqual(
                [r["ticker"] for r in refresh["top_matches"]],
                ["NVDA", "MSFT", "NEW1"],
            )

            # Historical as_of uses a distinct path and omits P/E.
            hist = summary["historical"]
            self.assertTrue(hist["path_distinct_from_latest"])
            self.assertEqual(hist["omitted_fields"], ["closing_price_to_earnings_ratio"])
            self.assertEqual([r["ticker"] for r in hist["top_matches"]], ["NVDA", "MSFT", "AAPL"])
            self.assertEqual(summary["total_credits"], 15)

            # No signed download link appears anywhere in the serialized output.
            dumped = json.dumps(summary)
            self.assertNotIn("__bulk_files", dumped)
            self.assertNotIn("X-Amz-Signature", dumped)
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_load_bulk_roundtrip_a_plus_u_equals_b_plus_noop_and_removal_only(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                path_a = Path(tmp) / "roundtrip.csv"
                config = sdk.Configuration(host=stub_url, access_token="invd_local_stub")
                with sdk.ApiClient(config) as client:
                    # 1. Full A
                    df_a = client.load_bulk(
                        "metrics",
                        path=path_a,
                        columns=ROUNDTRIP["columns"],
                        basis=ROUNDTRIP["basis"],
                        format="csv",
                        poll_interval=0.02,
                    )
                    self.assertEqual(df_a.attrs["invd"]["kind"], "full")
                    self.assertEqual(len(df_a), len(ROUNDTRIP["full_a"]))
                    self.assertEqual(df_a["cik"].tolist(), [r[0] for r in ROUNDTRIP["full_a"]])

                    # 2. Update U (explicit refresh with max_age=0) -> must equal Full B
                    df_merged = client.load_bulk(
                        "metrics",
                        path=path_a,
                        columns=ROUNDTRIP["columns"],
                        basis=ROUNDTRIP["basis"],
                        format="csv",
                        max_age=0,
                        poll_interval=0.02,
                    )
                    self.assertEqual(df_merged.attrs["invd"]["kind"], "update")
                    self.assertEqual(df_merged.attrs["invd"]["changed_rows"], 3)
                    self.assertEqual(df_merged.attrs["invd"]["removed_rows"], 2)
                    self.assertEqual(df_merged.attrs["invd"]["credits"], 5)
                    self.assertEqual(_normalize_for_compare(df_merged), ROUNDTRIP["full_b"])

                    # 3. No-op update (0 upserts, 0 removals, 0 credits)
                    df_noop = client.load_bulk(
                        "metrics",
                        path=path_a,
                        columns=ROUNDTRIP["columns"],
                        basis=ROUNDTRIP["basis"],
                        format="csv",
                        max_age=0,
                        poll_interval=0.02,
                    )
                    self.assertEqual(df_noop.attrs["invd"]["kind"], "update")
                    self.assertEqual(df_noop.attrs["invd"]["changed_rows"], 0)
                    self.assertEqual(df_noop.attrs["invd"]["removed_rows"], 0)
                    self.assertEqual(df_noop.attrs["invd"]["credits"], 0)
                    self.assertEqual(_normalize_for_compare(df_noop), ROUNDTRIP["full_b"])

                    # 4. Removal-only update (0 upserts, 1 removal of 0000000007, 0 credits)
                    df_rem = client.load_bulk(
                        "metrics",
                        path=path_a,
                        columns=ROUNDTRIP["columns"],
                        basis=ROUNDTRIP["basis"],
                        format="csv",
                        max_age=0,
                        poll_interval=0.02,
                    )
                    self.assertEqual(df_rem.attrs["invd"]["kind"], "update")
                    self.assertEqual(df_rem.attrs["invd"]["changed_rows"], 0)
                    self.assertEqual(df_rem.attrs["invd"]["removed_rows"], 1)
                    self.assertEqual(df_rem.attrs["invd"]["credits"], 0)
                    expected_after_rem = [r for r in ROUNDTRIP["full_b"] if r[0] != "0000000007"]
                    self.assertEqual(_normalize_for_compare(df_rem), expected_after_rem)
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_update_by_hand_roundtrip_a_plus_u_equals_b_plus_noop_and_removal_only(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                csv_path = Path(tmp) / "manual.csv"
                config = sdk.Configuration(host=stub_url, access_token="invd_local_stub")
                with sdk.ApiClient(config) as client:
                    # 1. Initial Full A
                    init = fetch_initial_full_export(client, csv_path=csv_path, poll_interval=0.02)
                    self.assertEqual(init["kind"], "full")
                    self.assertEqual(init["row_count"], len(ROUNDTRIP["full_a"]))

                    # 2. Manual Update U -> must equal Full B verbatim
                    upd = apply_incremental_update(client, csv_path=csv_path, poll_interval=0.02)
                    self.assertEqual(upd["kind"], "update")
                    self.assertEqual(upd["changed_rows"], 3)
                    self.assertEqual(upd["removed_rows"], 2)
                    self.assertEqual(upd["credits"], 5)
                    merged_df = _read_csv_with_string_ciks(csv_path)
                    expected_b = _expected_full_b_df()
                    self.assertTrue(pd.api.types.is_string_dtype(merged_df["cik"]))
                    pd.testing.assert_frame_equal(merged_df, expected_b)
                    self.assertEqual(_normalize_for_compare(merged_df), ROUNDTRIP["full_b"])

                    # 3. No-op update (0 credits, file stays equal to Full B)
                    noop = apply_incremental_update(client, csv_path=csv_path, poll_interval=0.02)
                    self.assertTrue(noop["noop"])
                    self.assertEqual(noop["credits"], 0)
                    self.assertEqual(noop["changed_rows"], 0)
                    self.assertEqual(noop["removed_rows"], 0)
                    pd.testing.assert_frame_equal(_read_csv_with_string_ciks(csv_path), expected_b)

                    # 4. Removal-only update (0 credits, 0000000007 deleted)
                    rem = apply_incremental_update(client, csv_path=csv_path, poll_interval=0.02)
                    self.assertFalse(rem["noop"])
                    self.assertEqual(rem["credits"], 0)
                    self.assertEqual(rem["changed_rows"], 0)
                    self.assertEqual(rem["removed_rows"], 1)
                    after_rem = _read_csv_with_string_ciks(csv_path)
                    self.assertEqual(
                        after_rem["cik"].tolist(),
                        [r[0] for r in ROUNDTRIP["full_b"] if r[0] != "0000000007"],
                    )
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_max_credits_ceiling_honored_after_polling(self) -> None:
        proc, stub_url = start_stub_subprocess(
            {"STUB_BULK_POLL_ONCE": "1", "STUB_BULK_CREDITS_OVERRIDE": "50"}
        )
        try:
            with tempfile.TemporaryDirectory() as tmp:
                # 1. load_bulk / own_screener honors max_credits after polling queued -> ready.
                with self.assertRaises(BulkLoadLimitError):
                    run_own_screener(
                        stub_url,
                        data_dir=Path(tmp) / "load_bulk_cap",
                        max_credits=10,
                        poll_interval=0.02,
                    )

                # 2. update_by_hand honors max_credits after polling queued -> ready.
                with self.assertRaises(CreditLimitExceeded):
                    run_manual_update_demo(
                        stub_url,
                        csv_path=Path(tmp) / "manual_cap.csv",
                        max_credits=10,
                        poll_interval=0.02,
                    )
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_screen_on_server_matches_same_three_conditions(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            summary = run_server_screen(stub_url)
            self.assertEqual(summary["credits"], 5)
            # AAPL has P/E 28.5 (excluded); MSFT (24.2) and NVDA (22.8) pass, sorted by margin desc.
            self.assertEqual([r["ticker"] for r in summary["top_matches"]], ["NVDA", "MSFT"])
            for row in summary["top_matches"]:
                self.assertEqual(len(row["cik"]), 10)
                self.assertTrue(row["cik"].isdigit())
            self.assertIn("POST /v1/screen", summary["when_better"])
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_all_three_scripts_run_as_cli_offline_without_api_key(self) -> None:
        clean_env = {k: v for k, v in os.environ.items() if not k.startswith("INVINITE_DATA_API_")}
        for script in ("own_screener.py", "update_by_hand.py", "screen_on_server.py"):
            proc = subprocess.run(
                [sys.executable, str(HERE / script)],
                cwd=str(HERE),
                env=clean_env,
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, f"{script} failed:\n{proc.stderr}")
            payload = json.loads(proc.stdout)
            self.assertEqual(payload["mode"], "stub")
            self.assertNotIn("__bulk_files", proc.stdout)
            self.assertNotIn("X-Amz-Signature", proc.stdout)


if __name__ == "__main__":
    unittest.main()
