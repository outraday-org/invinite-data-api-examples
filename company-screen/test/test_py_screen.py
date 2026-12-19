from __future__ import annotations

import json
import sys
import unittest
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from py_screen import load_fixture, run_py_screen_example, start_stub_subprocess


class TestPythonCompanyScreen(unittest.TestCase):
    def test_grouped_paging_flat_comparison_and_invalid_cases(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            summary = run_py_screen_example(stub_url)
            self.assertEqual(summary["groupedPageCount"], 2)
            self.assertEqual(summary["groupedTickers"], ["AAPL", "MSFT", "NVDA"])
            self.assertIs(summary["terminalHasMore"], False)
            self.assertEqual(summary["flatTickers"], ["AAPL", "MSFT"])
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
            proc.terminate()
            proc.wait(timeout=5)


if __name__ == "__main__":
    unittest.main()
