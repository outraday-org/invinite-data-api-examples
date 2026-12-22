from __future__ import annotations

import json
import sys
import unittest
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from py_screen import load_fixture, post_raw_screen, run_py_screen_example, start_stub_subprocess
import invinite_data_api as sdk


class TestPythonCompanyScreen(unittest.TestCase):
    def test_grouped_paging_flat_comparison_and_invalid_cases(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            summary = run_py_screen_example(stub_url)
            self.assertEqual(summary["groupedPageCount"], 2)
            self.assertEqual(summary["groupedTickers"], ["AAPL", "MSFT", "NVDA"])
            self.assertIs(summary["terminalHasMore"], False)
            self.assertEqual(summary["flatTickers"], ["AAPL", "MSFT"])
            self.assertEqual(
                summary["firstRowValueFlags"],
                {
                    "is_total_revenue": ["quality_reported"],
                    "ratio_net_margin_pct": ["quality_calculated"],
                    "growth_total_revenue:yoy": ["quality_estimated"],
                },
            )
            self.assertIs(summary["invalidDepthRejectedLocally"], True)
            self.assertEqual(summary["invalidDepthHttpCode"], "invalid_parameter")
            self.assertEqual(summary["invalidMixedHttpCode"], "invalid_parameter")

            with urllib.request.urlopen(f"{stub_url}/__captured", timeout=5) as resp:
                captured = json.loads(resp.read().decode("utf-8"))

            grouped_fixture = load_fixture("grouped-where.json")
            flat_fixture = load_fixture("flat-and.json")
            invalid_depth_fixture = load_fixture("invalid-depth.json")
            invalid_mixed_fixture = load_fixture("invalid-mixed.json")

            # Compare actual emitted wire bodies and query params (not just Pydantic types).
            # Pydantic's generated ScreenCompaniesRequest serializes schema defaults
            # (include_delisted=False, max_period_age_months=18) alongside the fixture keys.
            sdk_defaults = {"include_delisted": False, "max_period_age_months": 18}
            self.assertEqual(len(captured), 5)
            page1, page2, flat, depth, mixed = captured

            self.assertEqual(page1["query"], {"limit": "2"})
            self.assertEqual(page1["body"], {**grouped_fixture, **sdk_defaults})
            self.assertEqual(page2["query"], {"limit": "2", "cursor": "stub_screen_page_2"})
            self.assertEqual(page2["body"], page1["body"])
            self.assertEqual(flat["query"], {"limit": "2"})
            self.assertEqual(flat["body"], {**flat_fixture, **sdk_defaults})
            self.assertEqual(depth["body"], invalid_depth_fixture)
            self.assertEqual(mixed["body"], {**invalid_mixed_fixture, **sdk_defaults})
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_registration_only_subjects_cannot_enter_company_screen(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            # Python SDK 20.0.0 ScreenCompaniesRequest strictly rejects registration/pre-IPO switches locally.
            with self.assertRaises(ValueError):
                sdk.ScreenCompaniesRequest.from_dict(
                    {**load_fixture("grouped-where.json"), "include_pre_ipo": True}
                )
            with self.assertRaises(ValueError):
                sdk.ScreenCompaniesRequest.from_dict(
                    {**load_fixture("grouped-where.json"), "include_registrations": True}
                )

            for bad_body in (
                {"basis": "ttm", "where": {"and": [{"field": "offering_id", "op": "eq", "value": "0000000001-26-000001"}]}},
                {**load_fixture("grouped-where.json"), "include_pre_ipo": True},
            ):
                status, credits, problem = post_raw_screen(stub_url, bad_body, "invd_local_stub")
                self.assertEqual(status, 400)
                self.assertEqual(credits, "0")
                self.assertEqual(problem.get("code"), "invalid_parameter")
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)


if __name__ == "__main__":
    unittest.main()
