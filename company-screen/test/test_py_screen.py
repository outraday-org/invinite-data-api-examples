from __future__ import annotations

import copy
import json
import sys
import unittest
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from py_screen import load_fixture, post_raw_screen, run_py_screen_example, start_stub_subprocess
import invinite_data_api as sdk
from invinite_data_api.errors import as_api_error


def assert_mixed_overrides_preserved(body: dict[str, object], root_key: str) -> None:
    assert body.get("basis") == "ttm"
    where = body["where"]
    assert isinstance(where, dict)
    leaves = where[root_key]
    assert isinstance(leaves, list)
    assert leaves[0].get("basis") == "annual", "leaf 0 must retain annual pin"
    assert leaves[1].get("field") == "growth_total_revenue:yoy"
    assert leaves[1].get("basis") == "quarterly", "leaf 1 must retain quarterly pin"
    assert "basis" not in leaves[2], "leaf 2 must inherit default basis without injecting a pin"
    columns = body["columns"]
    assert isinstance(columns, list)
    assert columns[0] == {"field": "is_total_revenue", "basis": "annual"}
    assert columns[1] == {"field": "is_total_revenue", "basis": "quarterly"}
    assert columns[2] == "is_total_revenue"
    assert body["sort"] == {"field": "is_total_revenue", "basis": "annual", "direction": "desc"}


class TestPythonCompanyScreen(unittest.TestCase):
    def test_grouped_flat_mixed_matrix_and_invalid_cases(self) -> None:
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
            self.assertEqual(summary["mixedAndTickers"], ["SYN1"])
            self.assertEqual(summary["mixedOrPageCount"], 2)
            self.assertEqual(summary["mixedOrTickers"], ["SYN1", "SYN2", "SYN3"])
            self.assertIs(summary["mixedOrTerminalHasMore"], False)
            self.assertIsNone(summary["row02QuarterEnd"])
            self.assertIs(summary["row02HasQuarterlyRevenue"], False)
            self.assertEqual(summary["row03Margin"], 0)
            self.assertEqual(summary["cursorPinChangeCode"], "cursor_mismatch")
            self.assertEqual(summary["matrixTickers"], ["SYN1", "SYN2", "SYN3", "SYN4"])
            self.assertIs(summary["invalidDepthRejectedLocally"], True)
            self.assertEqual(summary["invalidDepthHttpCode"], "invalid_parameter")
            self.assertEqual(summary["invalidMixedHttpCode"], "invalid_parameter")
            self.assertEqual(summary["invalidDuplicateHttpCode"], "invalid_parameter")
            self.assertIs(summary["invalidPinRejectedLocally"], True)
            self.assertEqual(summary["invalidPinHttpCode"], "invalid_parameter")
            self.assertEqual(summary["refusals"], load_fixture("refusals.expected.json")["refusals"])

            with urllib.request.urlopen(f"{stub_url}/__captured", timeout=5) as resp:
                captured = json.loads(resp.read().decode("utf-8"))

            grouped_fixture = load_fixture("grouped-where.json")
            flat_fixture = load_fixture("flat-and.json")
            mixed_and_fixture = load_fixture("mixed-and.json")
            mixed_or_fixture = load_fixture("mixed-or.json")
            invalid_depth_fixture = load_fixture("invalid-depth.json")
            invalid_mixed_fixture = load_fixture("invalid-mixed.json")
            invalid_duplicate_fixture = load_fixture("invalid-duplicate-effective.json")
            invalid_pin_fixture = load_fixture("invalid-unrecognized-pin.json")

            # Compare actual emitted wire bodies and query params (not just Pydantic types).
            sdk_defaults: dict[str, object] = {"include_delisted": False, "max_period_age_months": 18}
            if "consistency" in sdk.ScreenCompaniesRequest.model_fields:
                sdk_defaults["consistency"] = "strict"
            self.assertEqual(len(captured), 12)
            (
                page1,
                page2,
                flat,
                mixed_and,
                mixed_or1,
                mixed_or2,
                pin_mismatch,
                matrix_get,
                depth,
                mixed,
                duplicate,
                pin,
            ) = captured

            self.assertEqual(page1["query"], {"limit": "2"})
            self.assertEqual(page1["body"], {**grouped_fixture, **sdk_defaults})
            self.assertEqual(page2["query"], {"limit": "2", "cursor": "stub_screen_page_2"})
            self.assertEqual(page2["body"], page1["body"])
            self.assertEqual(flat["query"], {"limit": "2"})
            self.assertEqual(flat["body"], {**flat_fixture, **sdk_defaults})

            self.assertEqual(mixed_and["query"], {"limit": "2"})
            self.assertEqual(mixed_and["body"], {**mixed_and_fixture, **sdk_defaults})
            assert_mixed_overrides_preserved(mixed_and["body"], "and")

            self.assertEqual(mixed_or1["query"], {"limit": "2"})
            self.assertEqual(mixed_or1["body"], {**mixed_or_fixture, **sdk_defaults})
            assert_mixed_overrides_preserved(mixed_or1["body"], "or")
            self.assertEqual(mixed_or2["query"], {"limit": "2", "cursor": "stub_mixed_or_page_2"})
            self.assertEqual(mixed_or2["body"], mixed_or1["body"])

            self.assertEqual(pin_mismatch["query"]["cursor"], "stub_mixed_or_page_2")
            self.assertEqual(
                pin_mismatch["body"]["sort"],
                {"field": "is_total_revenue", "basis": "ttm", "direction": "desc"},
            )

            self.assertEqual(matrix_get["method"], "GET")
            self.assertEqual(matrix_get["pathname"], "/v1/metrics/matrix")
            self.assertEqual(
                matrix_get["query"],
                {
                    "company": "SYN1,SYN2,SYN3,SYN4",
                    "basis": "ttm",
                    "metrics": "is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue",
                },
            )

            self.assertEqual(depth["body"], invalid_depth_fixture)
            self.assertEqual(mixed["body"], {**invalid_mixed_fixture, **sdk_defaults})
            self.assertEqual(duplicate["body"], {**invalid_duplicate_fixture, **sdk_defaults})
            self.assertEqual(pin["body"], invalid_pin_fixture)

            # Negative check: dropping an override fails assert_mixed_overrides_preserved.
            dropped = copy.deepcopy(mixed_and_fixture)
            del dropped["where"]["and"][1]["basis"]
            with self.assertRaises(AssertionError):
                assert_mixed_overrides_preserved(dropped, "and")
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_colon_bearing_matrix_selector_and_stale_period(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            config = sdk.Configuration(host=stub_url, access_token="invd_local_stub")
            with sdk.ApiClient(config) as client:
                metrics = sdk.MetricsApi(client)
                page = metrics.list_metrics_matrix(
                    company="SYN1,SYN4",
                    basis="ttm",
                    metrics="growth_total_revenue:yoy@quarterly,is_total_revenue",
                )
            self.assertEqual(page.data[0].values["growth_total_revenue:yoy@quarterly"], 24)
            self.assertEqual(page.data[1].values["growth_total_revenue:yoy@quarterly"], 45)
            self.assertIsNotNone(page.data[1].period_ends)
            assert page.data[1].period_ends is not None
            self.assertEqual(str(page.data[1].period_ends.quarterly), "2024-01-31")
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_later_problem_members_and_nested_issues_survive_the_sdk(self) -> None:
        proc, stub_url = start_stub_subprocess({"STUB_PROBLEM_EXTRA": json.dumps({"future_member": {"kept": True}})})
        try:
            with sdk.ApiClient(sdk.Configuration(host=stub_url, access_token="invd_local_stub")) as client:
                with self.assertRaises(sdk.ApiException) as raised:
                    sdk.ScreenApi(client).screen_companies(
                        screen_companies_request=sdk.ScreenCompaniesRequest.from_dict(
                            load_fixture("invalid-duplicate-effective.json")
                        ),
                        limit=2,
                    )
            problem = as_api_error(raised.exception)
            assert problem is not None and problem.errors is not None
            self.assertEqual((problem.code, problem.action, problem.retryable), ("invalid_parameter", "edit", False))
            self.assertEqual({k.lower(): v for k, v in problem.headers.items()}["x-credits-charged"], "0")
            self.assertEqual(problem.problem["future_member"], {"kept": True})
            self.assertEqual([issue["path"] for issue in problem.errors], ["/columns"])
            self.assertEqual(problem.errors[0]["future_member"], {"kept": True})
            self.assertTrue(problem.errors[0]["remedy"])
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            proc.terminate()
            proc.wait(timeout=5)

    def test_registration_only_subjects_cannot_enter_company_screen(self) -> None:
        proc, stub_url = start_stub_subprocess()
        try:
            # Python SDK ScreenCompaniesRequest strictly rejects registration/pre-IPO switches locally.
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
