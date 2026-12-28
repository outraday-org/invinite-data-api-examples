"""Unit and CLI tests for the offline Reverse DCF calculator."""

from __future__ import annotations

import copy
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

REVERSE_DCF_DIR = Path(__file__).resolve().parent
MODEL_PATH = REVERSE_DCF_DIR / "model.py"
EXAMPLE_PATH = REVERSE_DCF_DIR / "example.json"

if str(REVERSE_DCF_DIR) not in sys.path:
    sys.path.insert(0, str(REVERSE_DCF_DIR))

import model  # noqa: E402


def load_example_payload() -> dict:
    return json.loads(EXAMPLE_PATH.read_text(encoding="utf-8"))


def run_cli(
    args: list[str],
    *,
    cwd: Path | None = None,
) -> subprocess.CompletedProcess[str]:
    env = dict(os.environ)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return subprocess.run(
        [sys.executable, str(MODEL_PATH), *args],
        cwd=str(cwd) if cwd is not None else str(REVERSE_DCF_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


class TestReverseDcfSolver(unittest.TestCase):
    def test_exact_mathematical_round_trip(self) -> None:
        revenue = 1200.0
        margins = [0.18, 0.19, 0.20, 0.21, 0.22]
        discount_rate = 0.09
        terminal_growth = 0.025
        shares = 50.0
        net_debt = 300.0

        for true_g in (-0.10, 0.0, 0.08, 0.25):
            with self.subTest(true_g=true_g):
                forward = model.compute_dcf_pv(
                    revenue=revenue,
                    growth_rate=true_g,
                    fcf_margins=margins,
                    discount_rate=discount_rate,
                    terminal_growth=terminal_growth,
                )
                share_price = (forward.total_pv - net_debt) / shares
                self.assertGreater(share_price, 0.0)
                solved = model.solve_implied_revenue_growth(
                    enterprise_value=share_price * shares + net_debt,
                    revenue=revenue,
                    fcf_margins=margins,
                    discount_rate=discount_rate,
                    terminal_growth=terminal_growth,
                )
                self.assertEqual(solved.status, "solved")
                self.assertIsNotNone(solved.implied_revenue_cagr)
                assert solved.implied_revenue_cagr is not None
                self.assertAlmostEqual(solved.implied_revenue_cagr, true_g, delta=1e-6)

    def test_exact_endpoint_roots_accepted(self) -> None:
        revenue = 1000.0
        margins = [0.15, 0.16, 0.17, 0.18, 0.20]
        r = 0.10
        gt = 0.02

        for endpoint in (model.DEFAULT_MIN_GROWTH, model.DEFAULT_MAX_GROWTH):
            with self.subTest(endpoint=endpoint):
                target_ev = model.compute_dcf_pv(
                    revenue, endpoint, margins, r, gt
                ).total_pv
                solved = model.solve_implied_revenue_growth(
                    enterprise_value=target_ev,
                    revenue=revenue,
                    fcf_margins=margins,
                    discount_rate=r,
                    terminal_growth=gt,
                )
                self.assertEqual(solved.status, "solved")
                self.assertEqual(solved.implied_revenue_cagr, endpoint)

    def test_early_losses_and_terminal_share_over_one(self) -> None:
        revenue = 500.0
        margins = [-0.25, -0.10, 0.0, 0.05, 0.12]
        r = 0.10
        gt = 0.025
        true_g = 0.12
        forward = model.compute_dcf_pv(revenue, true_g, margins, r, gt)
        self.assertLess(forward.pv_explicit_fcf, 0.0)
        self.assertIsNotNone(forward.terminal_value_share)
        assert forward.terminal_value_share is not None
        self.assertGreater(forward.terminal_value_share, 1.0)

        solved = model.solve_implied_revenue_growth(
            enterprise_value=forward.total_pv,
            revenue=revenue,
            fcf_margins=margins,
            discount_rate=r,
            terminal_growth=gt,
        )
        self.assertEqual(solved.status, "solved")
        assert solved.implied_revenue_cagr is not None
        self.assertAlmostEqual(solved.implied_revenue_cagr, true_g, delta=1e-6)

    def test_ambiguous_margin_sign_reversal_rejected(self) -> None:
        payload = load_example_payload()
        payload["inputs"]["fcf_margins"] = [0.10, -0.05, 0.10, 0.15, 0.20]
        report = model.evaluate_report(payload)
        self.assertEqual(report["status"], "invalid_input")
        self.assertEqual(report["data_completeness"], "incomplete")
        self.assertEqual(report["reason"], "ambiguous_margin_path")
        self.assertIsNone(report["result"])
        self.assertEqual(report["sensitivity"]["cells"], [])

    def test_tiny_ev_solves_accurately(self) -> None:
        revenue = 1e-6
        margins = [0.10, 0.12, 0.14, 0.16, 0.18]
        r = 0.09
        gt = 0.02
        true_g = 0.05
        ev = model.compute_dcf_pv(revenue, true_g, margins, r, gt).total_pv
        solved = model.solve_implied_revenue_growth(
            enterprise_value=ev,
            revenue=revenue,
            fcf_margins=margins,
            discount_rate=r,
            terminal_growth=gt,
        )
        self.assertEqual(solved.status, "solved")
        assert solved.implied_revenue_cagr is not None
        self.assertAlmostEqual(solved.implied_revenue_cagr, true_g, delta=1e-6)

    def test_residual_not_met_on_iteration_exhaustion(self) -> None:
        solved = model.solve_implied_revenue_growth(
            enterprise_value=4500.0,
            revenue=1200.0,
            fcf_margins=[0.18, 0.19, 0.20, 0.21, 0.22],
            discount_rate=0.09,
            terminal_growth=0.025,
            max_iterations=1,
        )
        self.assertEqual(solved.status, "no_solution")
        self.assertEqual(solved.reason, "residual_not_met")
        self.assertIsNone(solved.implied_revenue_cagr)

    def test_no_solution_bounds(self) -> None:
        payload_low = load_example_payload()
        payload_low["inputs"]["share_price"] = 0.10
        payload_low["inputs"]["net_debt"] = 0.0
        report_low = model.evaluate_report(payload_low)
        self.assertEqual(report_low["status"], "no_solution")
        self.assertEqual(report_low["reason"], "target_below_lower_bound")
        self.assertIsNone(report_low["result"])

        payload_high = load_example_payload()
        payload_high["inputs"]["share_price"] = 100000.0
        report_high = model.evaluate_report(payload_high)
        self.assertEqual(report_high["status"], "no_solution")
        self.assertEqual(report_high["reason"], "target_above_upper_bound")
        self.assertIsNone(report_high["result"])

    def test_extreme_overflow_returns_numeric_range(self) -> None:
        payload = load_example_payload()
        payload["inputs"]["share_price"] = 1e305
        payload["inputs"]["shares"] = 1e10
        report = model.evaluate_report(payload)
        self.assertEqual(report["status"], "invalid_input")
        self.assertEqual(report["reason"], "numeric_range")
        self.assertIsNone(report["assumptions"]["market_cap"])
        self.assertIsNone(report["assumptions"]["enterprise_value"])
        json.loads(model.render_json(report))

        payload_rev = load_example_payload()
        payload_rev["inputs"]["share_price"] = 1e307
        payload_rev["inputs"]["shares"] = 1.0
        payload_rev["inputs"]["net_debt"] = 0.0
        payload_rev["inputs"]["revenue"] = 1e307
        report_rev = model.evaluate_report(payload_rev)
        self.assertEqual(report_rev["status"], "invalid_input")
        self.assertEqual(report_rev["reason"], "numeric_range")
        json.loads(model.render_json(report_rev))


class TestValidationAndUnits(unittest.TestCase):
    def test_unit_scales_millions_shares_billions_monetary(self) -> None:
        payload = load_example_payload()
        payload["units"]["share_scale"] = "millions"
        payload["units"]["monetary_scale"] = "billions"
        payload["inputs"]["net_debt"] = 0.3
        payload["inputs"]["revenue"] = 1.2
        report = model.evaluate_report(payload)
        self.assertEqual(report["status"], "solved")
        self.assertAlmostEqual(report["assumptions"]["market_cap"], 4.2, places=9)
        self.assertAlmostEqual(report["assumptions"]["enterprise_value"], 4.5, places=9)
        self.assertAlmostEqual(report["result"]["implied_revenue_cagr"], 0.04879815, delta=1e-5)

    def test_unit_scales_thousands_shares_millions_monetary(self) -> None:
        payload = load_example_payload()
        payload["units"]["share_scale"] = "thousands"
        payload["units"]["monetary_scale"] = "millions"
        payload["inputs"]["shares"] = 50000.0
        report = model.evaluate_report(payload)
        self.assertEqual(report["status"], "solved")
        self.assertAlmostEqual(report["assumptions"]["market_cap"], 4200.0, places=9)
        self.assertAlmostEqual(report["assumptions"]["enterprise_value"], 4500.0, places=9)

    def test_currency_mismatch_and_syntax_rejected(self) -> None:
        payload = load_example_payload()
        payload["units"]["price_currency"] = "EUR"
        report = model.evaluate_report(payload)
        self.assertEqual(report["status"], "invalid_input")
        self.assertEqual(report["reason"], "unit_mismatch")

        payload_bad = load_example_payload()
        payload_bad["units"]["currency"] = "usd"
        report_bad = model.evaluate_report(payload_bad)
        self.assertEqual(report_bad["status"], "invalid_input")
        self.assertEqual(report_bad["reason"], "invalid_currency")

    def test_percentage_vs_decimal_rejected(self) -> None:
        payload_r = load_example_payload()
        payload_r["inputs"]["discount_rate"] = 9.0
        report_r = model.evaluate_report(payload_r)
        self.assertEqual(report_r["status"], "invalid_input")
        self.assertEqual(report_r["reason"], "discount_rate_out_of_range")

        payload_m = load_example_payload()
        payload_m["inputs"]["fcf_margins"] = [20, 20, 20, 20, 20]
        report_m = model.evaluate_report(payload_m)
        self.assertEqual(report_m["status"], "invalid_input")
        self.assertEqual(report_m["reason"], "margin_out_of_range")

    def test_rate_and_sign_edge_cases(self) -> None:
        for r_val in (0.025, 0.02):
            with self.subTest(discount_rate=r_val):
                payload = load_example_payload()
                payload["inputs"]["discount_rate"] = r_val
                report = model.evaluate_report(payload)
                self.assertEqual(report["status"], "invalid_input")
                self.assertEqual(
                    report["reason"],
                    "discount_rate_not_greater_than_terminal_growth",
                )

        payload_ev = load_example_payload()
        payload_ev["inputs"]["net_debt"] = -5000.0
        report_ev = model.evaluate_report(payload_ev)
        self.assertEqual(report_ev["status"], "invalid_input")
        self.assertEqual(report_ev["reason"], "non_positive_enterprise_value")

        for y5_margin in (0.0, -0.05):
            with self.subTest(y5_margin=y5_margin):
                payload = load_example_payload()
                payload["inputs"]["fcf_margins"][4] = y5_margin
                report = model.evaluate_report(payload)
                self.assertEqual(report["status"], "invalid_input")
                self.assertEqual(report["reason"], "non_positive_terminal_fcf_margin")

        for rev_val in (0.0, -100.0):
            with self.subTest(revenue=rev_val):
                payload = load_example_payload()
                payload["inputs"]["revenue"] = rev_val
                report = model.evaluate_report(payload)
                self.assertEqual(report["status"], "invalid_input")
                self.assertEqual(report["reason"], "non_positive_value")

    def test_missing_null_bool_and_non_finite_produce_unknown(self) -> None:
        cases = [
            ("missing", lambda p: p["inputs"].pop("revenue")),
            ("null", lambda p: p["inputs"].__setitem__("revenue", None)),
            ("bool", lambda p: p["inputs"].__setitem__("shares", True)),
            ("nan", lambda p: p["inputs"].__setitem__("share_price", math.nan)),
            ("inf", lambda p: p["inputs"].__setitem__("net_debt", math.inf)),
            ("neg_inf", lambda p: p["inputs"].__setitem__("net_debt", -math.inf)),
        ]
        for label, mutate in cases:
            with self.subTest(case=label):
                payload = load_example_payload()
                mutate(payload)
                report = model.evaluate_report(payload)
                self.assertEqual(report["status"], "unknown")
                self.assertEqual(report["data_completeness"], "incomplete")
                self.assertTrue(report["missing_fields"])
                self.assertIsNone(report["result"])
                # Must serialize cleanly with allow_nan=False
                rendered = model.render_json(report)
                parsed = json.loads(rendered)
                self.assertEqual(parsed["status"], "unknown")

    def test_invalid_input_precedence_over_unknown(self) -> None:
        payload = load_example_payload()
        payload["inputs"]["revenue"] = None  # unknown
        payload["units"]["price_currency"] = "EUR"  # invalid_input
        report = model.evaluate_report(payload)
        self.assertEqual(report["status"], "invalid_input")
        self.assertEqual(report["reason"], "unit_mismatch")
        self.assertIn("inputs.revenue", report["missing_fields"])

    def test_date_validation_rules(self) -> None:
        payload_fmt = load_example_payload()
        payload_fmt["as_of_date"] = "20260331"
        report_fmt = model.evaluate_report(payload_fmt)
        self.assertEqual(report_fmt["status"], "invalid_input")
        self.assertEqual(report_fmt["reason"], "invalid_date")

        payload_after = load_example_payload()
        payload_after["inputs"]["price_date"] = "2026-04-01"
        payload_after["sources"]["share_price"]["as_of"] = "2026-04-01"
        report_after = model.evaluate_report(payload_after)
        self.assertEqual(report_after["status"], "invalid_input")
        self.assertEqual(report_after["reason"], "price_date_after_as_of_date")

        payload_future_src = load_example_payload()
        payload_future_src["sources"]["revenue"]["as_of"] = "2026-04-05"
        report_future_src = model.evaluate_report(payload_future_src)
        self.assertEqual(report_future_src["status"], "invalid_input")
        self.assertEqual(report_future_src["reason"], "source_date_after_as_of_date")

        payload_mismatch = load_example_payload()
        payload_mismatch["sources"]["share_price"]["as_of"] = "2026-03-30"
        report_mismatch = model.evaluate_report(payload_mismatch)
        self.assertEqual(report_mismatch["status"], "invalid_input")
        self.assertEqual(report_mismatch["reason"], "share_price_source_date_mismatch")

    def test_incomplete_provenance_and_absent_synthetic_permit_illustrative_solve(self) -> None:
        payload_src = load_example_payload()
        del payload_src["sources"]["net_debt"]
        payload_src["sources"]["revenue"]["as_of"] = None
        report_src = model.evaluate_report(payload_src)
        self.assertEqual(report_src["status"], "solved")
        self.assertEqual(report_src["data_completeness"], "incomplete")
        self.assertIn("net_debt", report_src["missing_sources"])
        self.assertIn("revenue", report_src["missing_sources"])

        payload_syn = load_example_payload()
        del payload_syn["synthetic"]
        report_syn = model.evaluate_report(payload_syn)
        self.assertEqual(report_syn["status"], "solved")
        self.assertIsNone(report_syn["synthetic"])
        self.assertEqual(report_syn["data_completeness"], "incomplete")
        self.assertIn("synthetic", report_syn["missing_fields"])

    def test_unknown_schema_keys_and_wrong_containers_rejected(self) -> None:
        report_list = model.evaluate_report([1, 2, 3])
        self.assertEqual(report_list["status"], "invalid_input")
        self.assertEqual(report_list["reason"], "invalid_type")

        payload_extra = load_example_payload()
        payload_extra["unexpected_field"] = 123
        report_extra = model.evaluate_report(payload_extra)
        self.assertEqual(report_extra["status"], "invalid_input")
        self.assertEqual(report_extra["reason"], "unknown_key")

        # Extra dynamic key in sources map is allowed when well-formed
        payload_dyn = load_example_payload()
        payload_dyn["sources"]["analyst_note"] = {
            "label": "Extra note",
            "as_of": "2026-03-31",
            "reference": "Synthetic commentary",
        }
        report_dyn = model.evaluate_report(payload_dyn)
        self.assertEqual(report_dyn["status"], "solved")
        self.assertEqual(report_dyn["data_completeness"], "complete")

        # Unknown key inside a source entry is rejected
        payload_bad_src = load_example_payload()
        payload_bad_src["sources"]["revenue"]["extra"] = "nope"
        report_bad_src = model.evaluate_report(payload_bad_src)
        self.assertEqual(report_bad_src["status"], "invalid_input")
        self.assertEqual(report_bad_src["reason"], "unknown_key")

    def test_duplicate_json_keys_rejected(self) -> None:
        with self.assertRaises(model.InputParseError):
            model.parse_json_text('{"synthetic": true, "synthetic": false}')


class TestSensitivityGrid(unittest.TestCase):
    def test_monotonic_cagr_and_local_invalid_rates(self) -> None:
        cells = model.build_sensitivity_table(
            enterprise_value=4500.0,
            revenue=1200.0,
            fcf_margins=[0.18, 0.19, 0.20, 0.21, 0.22],
            discount_rates=[0.02, 0.07, 0.09, 0.11],
            terminal_growth_rates=[0.025],
        )
        by_r = {c["discount_rate"]: c for c in cells}
        self.assertEqual(by_r[0.02]["status"], "invalid_rates")
        self.assertIsNone(by_r[0.02]["implied_revenue_cagr"])
        cagr_7 = by_r[0.07]["implied_revenue_cagr"]
        cagr_9 = by_r[0.09]["implied_revenue_cagr"]
        cagr_11 = by_r[0.11]["implied_revenue_cagr"]
        self.assertLess(cagr_7, cagr_9)
        self.assertLess(cagr_9, cagr_11)

    def test_default_axes_and_malformed_or_oversized_axes(self) -> None:
        payload_default = load_example_payload()
        del payload_default["sensitivity"]
        payload_default["inputs"]["discount_rate"] = 0.015  # r - 0.02 = -0.005 filtered out
        payload_default["inputs"]["terminal_growth"] = 0.01
        report_default = model.evaluate_report(payload_default)
        self.assertEqual(report_default["status"], "solved")
        self.assertTrue(
            all(0.0 < r < 1.0 for r in report_default["sensitivity"]["discount_rates"])
        )
        self.assertEqual(
            report_default["sensitivity"]["discount_rates"],
            [0.005, 0.015, 0.025, 0.035],
        )

        # Oversized axis (> 101)
        payload_big = load_example_payload()
        payload_big["sensitivity"]["discount_rates"] = [
            round(0.01 + i * 0.005, 6) for i in range(102)
        ]
        report_big = model.evaluate_report(payload_big)
        self.assertEqual(report_big["status"], "invalid_input")
        self.assertEqual(report_big["reason"], "axis_too_large")

        # Duplicate value in axis
        payload_dup = load_example_payload()
        payload_dup["sensitivity"]["discount_rates"] = [0.08, 0.09, 0.09]
        report_dup = model.evaluate_report(payload_dup)
        self.assertEqual(report_dup["status"], "invalid_input")
        self.assertEqual(report_dup["reason"], "duplicate_axis_value")

        # Empty axis
        payload_empty = load_example_payload()
        payload_empty["sensitivity"]["terminal_growth_rates"] = []
        report_empty = model.evaluate_report(payload_empty)
        self.assertEqual(report_empty["status"], "invalid_input")
        self.assertEqual(report_empty["reason"], "empty_axis")


class TestFixtureMarkdownAndCli(unittest.TestCase):
    def test_fixture_accuracy_and_cli_outputs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            out_json = tmp_dir / "report.json"
            out_md = tmp_dir / "report.md"
            proc = run_cli(
                [
                    "--input",
                    str(EXAMPLE_PATH),
                    "--json",
                    "--strict",
                    "--out-json",
                    str(out_json),
                    "--out-md",
                    str(out_md),
                ]
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            report = json.loads(proc.stdout)
            self.assertTrue(report["synthetic"])
            self.assertEqual(report["status"], "solved")
            self.assertEqual(report["data_completeness"], "complete")

            # Assert the three fixture sensitivity results within 0.01 percentage point (1e-4)
            cells = {
                (c["discount_rate"], c["terminal_growth"]): c["implied_revenue_cagr"]
                for c in report["sensitivity"]["cells"]
            }
            self.assertAlmostEqual(cells[(0.07, 0.025)], -0.0335, delta=1e-4)
            self.assertAlmostEqual(cells[(0.09, 0.025)], 0.0488, delta=1e-4)
            self.assertAlmostEqual(cells[(0.11, 0.025)], 0.1165, delta=1e-4)
            self.assertAlmostEqual(
                report["result"]["implied_revenue_cagr"], 0.0488, delta=1e-4
            )

            # Verify files written and Markdown/JSON agreement
            self.assertEqual(json.loads(out_json.read_text(encoding="utf-8")), report)
            md_text = out_md.read_text(encoding="utf-8")
            self.assertIn("Meridian Sensor Systems AG", md_text)
            self.assertIn("4.88%", md_text)
            self.assertIn("-3.35%", md_text)
            self.assertIn("11.65%", md_text)
            self.assertIn("4,500.00", md_text)

    def test_default_fixture_lookup_from_other_working_directory(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proc = run_cli(["--json", "--strict"], cwd=Path(tmp))
            self.assertEqual(proc.returncode, 0, proc.stderr)
            report = json.loads(proc.stdout)
            self.assertEqual(report["company"]["ticker"], "DEMO-MERIDIAN")
            self.assertEqual(report["status"], "solved")

    def test_markdown_escaping_untrusted_text(self) -> None:
        payload = load_example_payload()
        payload["company"]["name"] = "Evil [Link](https://example.test) | <script>"
        payload["sources"]["revenue"]["reference"] = "Row1\n| injected | `code`"
        report = model.evaluate_report(payload)
        md_text = model.render_markdown(report)
        self.assertNotIn("[Link](https://example.test)", md_text)
        self.assertNotIn("<script>", md_text)
        self.assertIn(r"\[Link\]\(https://example.test\)", md_text)
        self.assertIn(r"\<script\>", md_text)

    def test_cli_exit_codes_strict_vs_non_strict_and_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            # Incomplete provenance -> exit 0 without --strict, exit 1 with --strict
            incomplete = load_example_payload()
            del incomplete["sources"]["net_debt"]
            inc_path = tmp_dir / "incomplete.json"
            inc_path.write_text(json.dumps(incomplete), encoding="utf-8")

            p0 = run_cli(["--input", str(inc_path), "--json"])
            self.assertEqual(p0.returncode, 0)
            p1 = run_cli(["--input", str(inc_path), "--json", "--strict"])
            self.assertEqual(p1.returncode, 1)

            # Malformed JSON -> exit 2, sanitized stderr (no local path or payload)
            bad_json = tmp_dir / "bad.json"
            bad_json.write_text('{"secret_payload": 123', encoding="utf-8")
            p_bad = run_cli(["--input", str(bad_json)])
            self.assertEqual(p_bad.returncode, 2)
            self.assertNotIn("secret_payload", p_bad.stderr)
            self.assertNotIn(str(tmp_dir), p_bad.stderr)
            self.assertNotIn("Traceback", p_bad.stderr)

            # Invalid UTF-8 -> exit 2
            bad_utf8 = tmp_dir / "bad_utf8.json"
            bad_utf8.write_bytes(b"\xff\xfe\xfd")
            p_utf8 = run_cli(["--input", str(bad_utf8)])
            self.assertEqual(p_utf8.returncode, 2)
            self.assertNotIn(str(tmp_dir), p_utf8.stderr)

            # Missing file -> exit 2
            missing = tmp_dir / "does-not-exist.json"
            p_miss = run_cli(["--input", str(missing)])
            self.assertEqual(p_miss.returncode, 2)
            self.assertNotIn(str(tmp_dir), p_miss.stderr)

    def test_output_destination_preflight_rejections(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            inp = tmp_dir / "input.json"
            inp.write_text(EXAMPLE_PATH.read_text(encoding="utf-8"), encoding="utf-8")

            # Input/output alias
            p_alias = run_cli(["--input", str(inp), "--out-json", str(inp)])
            self.assertEqual(p_alias.returncode, 2)
            self.assertIn("alias", p_alias.stderr.lower())

            # Duplicate destinations
            dup = tmp_dir / "same.out"
            p_dup = run_cli(
                ["--input", str(inp), "--out-json", str(dup), "--out-md", str(dup)]
            )
            self.assertEqual(p_dup.returncode, 2)
            self.assertIn("duplicate", p_dup.stderr.lower())

            # Symlink target
            real_target = tmp_dir / "real.json"
            real_target.write_text("original", encoding="utf-8")
            link_target = tmp_dir / "link.json"
            os.symlink(real_target, link_target)
            p_sym = run_cli(["--input", str(inp), "--out-json", str(link_target)])
            self.assertEqual(p_sym.returncode, 2)
            self.assertIn("symlink", p_sym.stderr.lower())
            self.assertEqual(real_target.read_text(encoding="utf-8"), "original")

            # Non-regular existing file (directory)
            subdir = tmp_dir / "adir"
            subdir.mkdir()
            p_dir = run_cli(["--input", str(inp), "--out-json", str(subdir)])
            self.assertEqual(p_dir.returncode, 2)

    def test_staging_failure_preserves_existing_outputs_and_cleans_up(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            inp = tmp_dir / "in.json"
            inp.write_text("{}", encoding="utf-8")
            out_json = tmp_dir / "out.json"
            out_md = tmp_dir / "out.md"
            out_json.write_text("keep-json", encoding="utf-8")
            out_md.write_text("keep-md", encoding="utf-8")

            def fail_second_stage(flag: str, _dest: Path) -> None:
                if flag == "--out-md":
                    raise OSError("disk full")

            with self.assertRaises(model.OutputWriteError):
                model.write_output_files(
                    [
                        ("--out-json", out_json, '{"new": 1}\n'),
                        ("--out-md", out_md, "# new\n"),
                    ],
                    inp,
                    stage_hook=fail_second_stage,
                )

            self.assertEqual(out_json.read_text(encoding="utf-8"), "keep-json")
            self.assertEqual(out_md.read_text(encoding="utf-8"), "keep-md")
            leftovers = [p for p in tmp_dir.iterdir() if p.name.endswith(".tmp")]
            self.assertEqual(leftovers, [])

    def test_replacement_failure_cleans_up_and_reports_partial_replacement(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            inp = tmp_dir / "in.json"
            inp.write_text("{}", encoding="utf-8")
            out_json = tmp_dir / "out.json"
            out_md = tmp_dir / "out.md"
            out_json.write_text("old-json", encoding="utf-8")
            out_md.write_text("old-md", encoding="utf-8")

            calls = 0

            def fail_second_replace(src: str | os.PathLike[str], dst: str | os.PathLike[str]) -> None:
                nonlocal calls
                calls += 1
                if calls == 2:
                    raise OSError("simulated replace failure")
                os.replace(src, dst)

            with self.assertRaises(model.OutputWriteError) as ctx:
                model.write_output_files(
                    [
                        ("--out-json", out_json, '{"new": 1}\n'),
                        ("--out-md", out_md, "# new\n"),
                    ],
                    inp,
                    replace_fn=fail_second_replace,
                )

            self.assertEqual(ctx.exception.replaced_flags, ("--out-json",))
            self.assertIn("partial replacement", ctx.exception.sanitized_message.lower())
            self.assertIn("--out-json", ctx.exception.sanitized_message)
            self.assertNotIn(str(tmp_dir), ctx.exception.sanitized_message)
            leftovers = [p for p in tmp_dir.iterdir() if p.name.endswith(".tmp")]
            self.assertEqual(leftovers, [])


if __name__ == "__main__":
    unittest.main()
