#!/usr/bin/env python3
"""Unit tests for portfolio-agent/risk-budget/check.py (stdlib unittest only)."""
from __future__ import annotations

import copy
import io
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

RISK_BUDGET_DIR = Path(__file__).resolve().parent
if str(RISK_BUDGET_DIR) not in sys.path:
    sys.path.insert(0, str(RISK_BUDGET_DIR))

import check  # noqa: E402


def make_base_payload() -> dict:
    """Return a valid synthetic payload that passes all checks."""
    return {
        "schema_version": 1,
        "synthetic": True,
        "currency": "USD",
        "nav": 100000.0,
        "scenarios": [
            "ai_capex_pullback",
            "rates_up_200bps",
            "industrial_recession",
        ],
        "limits": {
            "max_position_weight": 0.10,
            "max_tag_exposure": 0.25,
            "tag_limits": {
                "ai_capex": 0.22,
            },
            "max_portfolio_stress_loss": 0.12,
        },
        "positions": [
            {
                "id": "POS-A",
                "symbol": "DEMO-A",
                "name": "Alpha Synthetic Corp.",
                "market_value": 5000.0,
                "risk_tags": ["ai_capex", "eu_industrial"],
                "scenario_losses": {
                    "ai_capex_pullback": 0.30,
                    "rates_up_200bps": 0.15,
                    "industrial_recession": 0.20,
                },
            }
        ],
        "candidate": {
            "id": "POS-B",
            "symbol": "DEMO-B",
            "name": "Beta Synthetic Inc.",
            "action": "entry",
            "buy_amount": 5000.0,
            "risk_tags": ["ai_capex", "power_grid"],
            "scenario_losses": {
                "ai_capex_pullback": 0.30,
                "rates_up_200bps": 0.15,
                "industrial_recession": 0.20,
            },
        },
    }


def run_cli(
    args: list[str], *, cwd: Path | None = None
) -> subprocess.CompletedProcess[str]:
    env = dict(os.environ)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return subprocess.run(
        [sys.executable, str(RISK_BUDGET_DIR / "check.py"), *args],
        cwd=str(cwd or RISK_BUDGET_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


class RiskBudgetEvaluationTests(unittest.TestCase):
    def test_empty_portfolio_pass_and_oversized_block(self) -> None:
        payload = make_base_payload()
        payload["positions"] = []
        payload["candidate"]["buy_amount"] = 8000.0
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "pass")
        self.assertAlmostEqual(report["before"]["candidate_value"], 0.0)
        self.assertAlmostEqual(report["after"]["candidate_weight"], 0.08)
        self.assertAlmostEqual(report["max_allowed_buy"], 10000.0)
        self.assertEqual(report["binding_constraints"], ["position_weight"])

        oversized = copy.deepcopy(payload)
        oversized["candidate"]["buy_amount"] = 12000.0
        blocked = check.evaluate_risk_budget(oversized)
        self.assertEqual(blocked["status"], "block")
        self.assertAlmostEqual(blocked["max_allowed_buy"], 10000.0)
        self.assertEqual(blocked["binding_constraints"], ["position_weight"])

    def test_single_position_weight_breach(self) -> None:
        payload = make_base_payload()
        payload["candidate"]["buy_amount"] = 10500.0
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "block")
        self.assertAlmostEqual(report["max_allowed_buy"], 10000.0)
        self.assertIn("position_weight", report["binding_constraints"])

    def test_shared_risk_tag_breach_and_override_precedence(self) -> None:
        payload = make_base_payload()
        payload["positions"] = [
            {
                "id": f"POS-{i}",
                "symbol": f"DEMO-{i}",
                "name": f"Synthetic Co {i}",
                "market_value": 6000.0,
                "risk_tags": ["ai_capex"],
                "scenario_losses": {
                    "ai_capex_pullback": 0.10,
                    "rates_up_200bps": 0.10,
                    "industrial_recession": 0.10,
                },
            }
            for i in range(3)
        ]
        # Existing ai_capex = 18,000; tag_limits override is 22% (22,000) < default 25% (25,000)
        payload["candidate"]["buy_amount"] = 6000.0
        payload["candidate"]["risk_tags"] = ["ai_capex"]
        payload["candidate"]["scenario_losses"] = {
            "ai_capex_pullback": 0.10,
            "rates_up_200bps": 0.10,
            "industrial_recession": 0.10,
        }
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "block")
        self.assertAlmostEqual(report["max_allowed_buy"], 4000.0)
        self.assertEqual(report["binding_constraints"], ["tag:ai_capex"])

        # Override looser than max_tag_exposure takes precedence too
        looser = copy.deepcopy(payload)
        looser["limits"]["tag_limits"]["ai_capex"] = 0.30
        looser_report = check.evaluate_risk_budget(looser)
        self.assertEqual(looser_report["status"], "pass")
        self.assertAlmostEqual(looser_report["after"]["tags"]["ai_capex"]["limit"], 0.30)

    def test_stress_loss_breach_and_exact_max_allowed_buy_passes(self) -> None:
        payload = make_base_payload()
        payload["positions"][0]["market_value"] = 8000.0
        payload["positions"][0]["scenario_losses"]["ai_capex_pullback"] = 0.90
        # Before stress loss = 7200; limit = 12000; remaining = 4800
        # Candidate loss = 0.80 -> max_allowed_buy = 4800 / 0.80 = 6000
        payload["candidate"]["buy_amount"] = 7000.0
        payload["candidate"]["scenario_losses"]["ai_capex_pullback"] = 0.80
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "block")
        self.assertAlmostEqual(report["max_allowed_buy"], 6000.0)
        self.assertEqual(report["binding_constraints"], ["scenario:ai_capex_pullback"])

        resized = copy.deepcopy(payload)
        resized["candidate"]["buy_amount"] = report["max_allowed_buy"]
        resized_report = check.evaluate_risk_budget(resized)
        self.assertEqual(resized_report["status"], "pass")

    def test_add_valid_reordered_tags_and_conflicts(self) -> None:
        payload = make_base_payload()
        payload["candidate"] = {
            "id": "POS-A",
            "symbol": " demo-a ",  # case-insensitive + trimmed match
            "name": "Alpha Synthetic Corp.",
            "action": "add",
            "buy_amount": 3000.0,
            "risk_tags": ["eu_industrial", "ai_capex"],  # reordered set
            "scenario_losses": {
                "ai_capex_pullback": 0.30,
                "rates_up_200bps": 0.15,
                "industrial_recession": 0.20,
            },
        }
        pass_rep = check.evaluate_risk_budget(payload)
        self.assertEqual(pass_rep["status"], "pass")
        self.assertAlmostEqual(pass_rep["before"]["candidate_value"], 5000.0)
        self.assertAlmostEqual(pass_rep["after"]["candidate_value"], 8000.0)
        self.assertAlmostEqual(pass_rep["max_allowed_buy"], 5000.0)

        # Oversized add -> block
        block_payload = copy.deepcopy(payload)
        block_payload["candidate"]["buy_amount"] = 6000.0
        block_rep = check.evaluate_risk_budget(block_payload)
        self.assertEqual(block_rep["status"], "block")
        self.assertEqual(block_rep["binding_constraints"], ["position_weight"])

        # Add on missing position -> unknown
        missing = copy.deepcopy(payload)
        missing["candidate"]["id"] = "POS-MISSING"
        missing["candidate"]["symbol"] = "DEMO-MISSING"
        self.assertEqual(check.evaluate_risk_budget(missing)["status"], "unknown")

        # Add with mismatched id vs symbol -> unknown
        mismatch = copy.deepcopy(payload)
        mismatch["candidate"]["symbol"] = "DEMO-OTHER"
        self.assertEqual(check.evaluate_risk_budget(mismatch)["status"], "unknown")

        # Entry on existing id or symbol (case-insensitive) -> unknown
        entry_dup_id = make_base_payload()
        entry_dup_id["candidate"]["id"] = "POS-A"
        self.assertEqual(check.evaluate_risk_budget(entry_dup_id)["status"], "unknown")

        entry_dup_sym = make_base_payload()
        entry_dup_sym["candidate"]["symbol"] = "demo-a"
        self.assertEqual(check.evaluate_risk_budget(entry_dup_sym)["status"], "unknown")

        # Add with conflicting tags -> unknown
        bad_tags = copy.deepcopy(payload)
        bad_tags["candidate"]["risk_tags"] = ["ai_capex"]
        self.assertEqual(check.evaluate_risk_budget(bad_tags)["status"], "unknown")

        # Add with conflicting scenario losses -> unknown
        bad_loss = copy.deepcopy(payload)
        bad_loss["candidate"]["scenario_losses"]["ai_capex_pullback"] = 0.31
        self.assertEqual(check.evaluate_risk_budget(bad_loss)["status"], "unknown")

    def test_zero_loss_candidate_normal_and_at_exhausted_budget(self) -> None:
        payload = make_base_payload()
        # Exhaust ai_capex_pullback budget exactly: 20,000 * 0.60 = 12,000 (12% of 100k)
        payload["positions"] = [
            {
                "id": "POS-1",
                "symbol": "DEMO-1",
                "name": "One Corp.",
                "market_value": 10000.0,
                "risk_tags": ["t1"],
                "scenario_losses": {
                    "ai_capex_pullback": 0.60,
                    "rates_up_200bps": 0.10,
                    "industrial_recession": 0.10,
                },
            },
            {
                "id": "POS-2",
                "symbol": "DEMO-2",
                "name": "Two Corp.",
                "market_value": 10000.0,
                "risk_tags": ["t2"],
                "scenario_losses": {
                    "ai_capex_pullback": 0.60,
                    "rates_up_200bps": 0.10,
                    "industrial_recession": 0.10,
                },
            },
        ]
        payload["candidate"]["buy_amount"] = 5000.0
        payload["candidate"]["risk_tags"] = ["defensive"]
        payload["candidate"]["scenario_losses"] = {
            "ai_capex_pullback": 0.0,
            "rates_up_200bps": 0.0,
            "industrial_recession": 0.0,
        }
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "pass")
        self.assertAlmostEqual(report["max_allowed_buy"], 10000.0)
        self.assertEqual(report["binding_constraints"], ["position_weight"])

    def test_tied_binding_constraints_sorted(self) -> None:
        payload = make_base_payload()
        # Position headroom = 10,000
        # Tag headroom for ai_capex: limit 0.22 * 100k = 22k; existing 12k -> 10,000
        # Scenario headroom for ai_capex_pullback: limit 12k; existing 6k; cand loss 0.60 -> 6k / 0.60 = 10,000
        payload["positions"] = [
            {
                "id": "POS-1",
                "symbol": "DEMO-1",
                "name": "One Corp.",
                "market_value": 6000.0,
                "risk_tags": ["ai_capex"],
                "scenario_losses": {
                    "ai_capex_pullback": 0.50,
                    "rates_up_200bps": 0.10,
                    "industrial_recession": 0.10,
                },
            },
            {
                "id": "POS-2",
                "symbol": "DEMO-2",
                "name": "Two Corp.",
                "market_value": 6000.0,
                "risk_tags": ["ai_capex"],
                "scenario_losses": {
                    "ai_capex_pullback": 0.50,
                    "rates_up_200bps": 0.10,
                    "industrial_recession": 0.10,
                },
            },
        ]
        payload["candidate"]["buy_amount"] = 10000.0
        payload["candidate"]["risk_tags"] = ["ai_capex"]
        payload["candidate"]["scenario_losses"] = {
            "ai_capex_pullback": 0.60,
            "rates_up_200bps": 0.10,
            "industrial_recession": 0.10,
        }
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "pass")
        self.assertAlmostEqual(report["max_allowed_buy"], 10000.0)
        self.assertEqual(
            report["binding_constraints"],
            ["position_weight", "scenario:ai_capex_pullback", "tag:ai_capex"],
        )

    def test_pre_existing_unrelated_breaches_block_with_zero_cap(self) -> None:
        payload = make_base_payload()
        # Unrelated position breaches position weight (15% > 10%) and tag_other (15% > 10% override)
        # and scenario industrial_recession (15k * 0.90 = 13.5k > 12k)
        payload["limits"]["tag_limits"]["unrelated_tag"] = 0.10
        payload["positions"] = [
            {
                "id": "POS-OVER",
                "symbol": "DEMO-OVER",
                "name": "Oversized Synthetic Co.",
                "market_value": 15000.0,
                "risk_tags": ["unrelated_tag"],
                "scenario_losses": {
                    "ai_capex_pullback": 0.10,
                    "rates_up_200bps": 0.10,
                    "industrial_recession": 0.90,
                },
            }
        ]
        payload["candidate"]["buy_amount"] = 1000.0
        payload["candidate"]["risk_tags"] = ["fresh_tag"]
        payload["candidate"]["scenario_losses"] = {
            "ai_capex_pullback": 0.0,
            "rates_up_200bps": 0.0,
            "industrial_recession": 0.0,
        }
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "block")
        self.assertEqual(report["max_allowed_buy"], 0.0)
        self.assertEqual(report["max_allowed_buy_pct"], 0.0)
        self.assertEqual(
            report["binding_constraints"],
            [
                "position:POS-OVER",
                "scenario:industrial_recession",
                "tag:unrelated_tag",
            ],
        )

    def test_bundled_example_fixture_exact_arithmetic(self) -> None:
        raw = (RISK_BUDGET_DIR / "example.json").read_text(encoding="utf-8")
        payload = check.load_json_strict(raw)
        self.assertIs(payload["synthetic"], True)

        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "block")
        self.assertIs(report["synthetic"], True)
        self.assertAlmostEqual(report["before"]["tags"]["ai_capex"]["weight"], 0.21)
        self.assertAlmostEqual(report["after"]["tags"]["ai_capex"]["weight"], 0.29)
        self.assertAlmostEqual(report["before"]["tags"]["ai_capex"]["limit"], 0.22)
        self.assertAlmostEqual(
            report["before"]["scenarios"]["ai_capex_pullback"]["loss_amount"], 11760.0
        )
        self.assertAlmostEqual(
            report["after"]["scenarios"]["ai_capex_pullback"]["loss_amount"], 15360.0
        )
        self.assertEqual(report["binding_constraints"], ["scenario:ai_capex_pullback"])

        expected_cap = (12000.0 - 11760.0) / 0.45
        self.assertAlmostEqual(report["max_allowed_buy"], expected_cap, places=9)
        self.assertGreater(report["max_allowed_buy"], 0.0)
        self.assertLess(report["max_allowed_buy"], payload["candidate"]["buy_amount"])

        # $533.33 passes, $533.34 blocks
        pass_case = copy.deepcopy(payload)
        pass_case["candidate"]["buy_amount"] = 533.33
        self.assertEqual(check.evaluate_risk_budget(pass_case)["status"], "pass")

        block_case = copy.deepcopy(payload)
        block_case["candidate"]["buy_amount"] = 533.34
        self.assertEqual(check.evaluate_risk_budget(block_case)["status"], "block")


class ValidationAndSafetyTests(unittest.TestCase):
    def _assert_unknown(self, payload: object, secret_token: str | None = None) -> dict:
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "unknown")
        self.assertIsNone(report["max_allowed_buy"])
        self.assertIsNone(report["max_allowed_buy_pct"])
        self.assertIsNone(report["before"])
        self.assertIsNone(report["after"])
        self.assertEqual(report["binding_constraints"], [])
        self.assertTrue(len(report["reasons"]) >= 1)
        # Ensure strict JSON serialization never fails
        dumped = json.dumps(report, allow_nan=False)
        if secret_token is not None:
            self.assertNotIn(secret_token, dumped)
            self.assertNotIn(secret_token, check.render_markdown(report))
        return report

    def test_validation_matrix(self) -> None:
        # Non-dict root
        self._assert_unknown(["not", "an", "object"])
        self._assert_unknown(None)

        # Schema version variants
        for bad_sv in (2, 0, 1.0, True, "1", None):
            p = make_base_payload()
            p["schema_version"] = bad_sv
            self._assert_unknown(p)

        # Synthetic false / missing / non-bool, ensuring private data is never echoed
        for bad_syn in (False, "true", 1, None):
            p = make_base_payload()
            p["synthetic"] = bad_syn
            p["positions"][0]["name"] = "PRIVATE_HOLDING_SECRET_NAME"
            self._assert_unknown(p, secret_token="PRIVATE_HOLDING_SECRET_NAME")

        p_missing_syn = make_base_payload()
        del p_missing_syn["synthetic"]
        p_missing_syn["candidate"]["name"] = "SECRET_CANDIDATE_99"
        self._assert_unknown(p_missing_syn, secret_token="SECRET_CANDIDATE_99")

        # Invalid currency
        for bad_ccy in ("usd", "US", "USDD", "US1", "€UR", "", 123):
            p = make_base_payload()
            p["currency"] = bad_ccy
            self._assert_unknown(p)

        # Invalid nav
        for bad_nav in (0, -100.0, True, False, None, float("nan"), float("inf"), "100000"):
            p = make_base_payload()
            p["nav"] = bad_nav
            self._assert_unknown(p)

        # Empty or duplicate scenarios
        p_empty_scen = make_base_payload()
        p_empty_scen["scenarios"] = []
        self._assert_unknown(p_empty_scen)

        p_dup_scen = make_base_payload()
        p_dup_scen["scenarios"] = ["ai_capex_pullback", " ai_capex_pullback "]
        self._assert_unknown(p_dup_scen)

        # Unknown schema keys
        p_extra_root = make_base_payload()
        p_extra_root["unexpected"] = 123
        self._assert_unknown(p_extra_root)

        p_extra_limits = make_base_payload()
        p_extra_limits["limits"]["extra_limit"] = 0.5
        self._assert_unknown(p_extra_limits)

        p_extra_pos = make_base_payload()
        p_extra_pos["positions"][0]["extra"] = "x"
        self._assert_unknown(p_extra_pos)

        p_extra_cand = make_base_payload()
        p_extra_cand["candidate"]["extra"] = "x"
        self._assert_unknown(p_extra_cand)

        # Wrong container types
        p_bad_pos_container = make_base_payload()
        p_bad_pos_container["positions"] = {}
        self._assert_unknown(p_bad_pos_container)

        p_bad_limits_container = make_base_payload()
        p_bad_limits_container["limits"] = []
        self._assert_unknown(p_bad_limits_container)

        p_bad_tag_limits = make_base_payload()
        p_bad_tag_limits["limits"]["tag_limits"] = ["ai_capex"]
        self._assert_unknown(p_bad_tag_limits)

        # Duplicate normalized keys in tag_limits and scenario_losses
        p_dup_tag_lim = make_base_payload()
        p_dup_tag_lim["limits"]["tag_limits"] = {"ai_capex": 0.2, " ai_capex ": 0.25}
        self._assert_unknown(p_dup_tag_lim)

        p_dup_scen_key = make_base_payload()
        p_dup_scen_key["candidate"]["scenario_losses"][" ai_capex_pullback "] = 0.30
        self._assert_unknown(p_dup_scen_key)

        # Duplicate position IDs and case-insensitive symbol collisions
        p_dup_id = make_base_payload()
        pos2 = copy.deepcopy(p_dup_id["positions"][0])
        pos2["symbol"] = "DEMO-Z"
        p_dup_id["positions"].append(pos2)
        self._assert_unknown(p_dup_id)

        p_dup_sym = make_base_payload()
        pos3 = copy.deepcopy(p_dup_sym["positions"][0])
        pos3["id"] = "POS-Z"
        pos3["symbol"] = "demo-a"
        p_dup_sym["positions"].append(pos3)
        self._assert_unknown(p_dup_sym)

        # Missing / extra / invalid scenario losses on position and candidate
        p_miss_pos_loss = make_base_payload()
        del p_miss_pos_loss["positions"][0]["scenario_losses"]["rates_up_200bps"]
        self._assert_unknown(p_miss_pos_loss)

        p_miss_cand_loss = make_base_payload()
        del p_miss_cand_loss["candidate"]["scenario_losses"]["rates_up_200bps"]
        self._assert_unknown(p_miss_cand_loss)

        p_extra_loss = make_base_payload()
        p_extra_loss["candidate"]["scenario_losses"]["undeclared_scenario"] = 0.1
        self._assert_unknown(p_extra_loss)

        for bad_loss in (None, -0.01, 1.01, float("nan"), float("inf"), True, False, "0.2"):
            p1 = make_base_payload()
            p1["positions"][0]["scenario_losses"]["ai_capex_pullback"] = bad_loss
            self._assert_unknown(p1)

            p2 = make_base_payload()
            p2["candidate"]["scenario_losses"]["ai_capex_pullback"] = bad_loss
            self._assert_unknown(p2)

        # Extreme numbers causing non-finite arithmetic overflow
        p_overflow = make_base_payload()
        p_overflow["nav"] = 1e308
        p_overflow["positions"][0]["market_value"] = 1e308
        p_overflow["candidate"]["buy_amount"] = 1e308
        rep_overflow = self._assert_unknown(p_overflow)
        self.assertTrue(any("non_finite_result" in r for r in rep_overflow["reasons"]))

    def test_markdown_escaping_and_floor_rounding(self) -> None:
        payload = make_base_payload()
        payload["positions"] = [
            {
                "id": "POS-1",
                "symbol": "DEMO-1",
                "name": "Alpha | `Injected` <script>\nLine2",
                "market_value": 9000.0,
                "risk_tags": ["tag_a"],
                "scenario_losses": {
                    "ai_capex_pullback": 0.90,
                    "rates_up_200bps": 0.10,
                    "industrial_recession": 0.10,
                },
            }
        ]
        # Remaining stress budget = 12000 - 8100 = 3900
        # Choose candidate loss = 0.7 -> 3900 / 0.7 = 5571.428571...
        # Must floor to 5,571.42 (never round up to 5,571.43)
        payload["candidate"]["name"] = "Cand | *bold* _it_ [link](x)\nBreak"
        payload["candidate"]["buy_amount"] = 6000.0
        payload["candidate"]["scenario_losses"]["ai_capex_pullback"] = 0.70
        report = check.evaluate_risk_budget(payload)
        self.assertEqual(report["status"], "block")
        self.assertAlmostEqual(report["max_allowed_buy"], 3900.0 / 0.70)

        md = check.render_markdown(report)
        self.assertIn("USD 5,571.42", md)
        self.assertNotIn("USD 5,571.43", md)
        self.assertIn(r"Cand \| \*bold\* \_it\_ \[link\](x) Break", md)
        self.assertNotIn("\nBreak", md)


class CliAndOutputSafetyTests(unittest.TestCase):
    def test_cli_default_from_different_cwd_and_json_and_strict(self) -> None:
        with tempfile.TemporaryDirectory() as other_dir:
            res = run_cli([], cwd=Path(other_dir))
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            self.assertIn("# Portfolio Risk-Budget Stress Check", res.stdout)
            self.assertIn("`block`", res.stdout)
            self.assertIn("USD 533.33", res.stdout)

            res_json = run_cli(["--json", "--strict"], cwd=Path(other_dir))
            self.assertEqual(res_json.returncode, 1)
            parsed = json.loads(res_json.stdout)
            self.assertEqual(parsed["status"], "block")
            self.assertAlmostEqual(parsed["max_allowed_buy"], 240.0 / 0.45)

    def test_cli_strict_and_non_strict_exit_codes_and_out_dir(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            pass_file = tmp_path / "pass.json"
            pass_file.write_text(json.dumps(make_base_payload()), encoding="utf-8")

            block_payload = make_base_payload()
            block_payload["candidate"]["buy_amount"] = 15000.0
            block_file = tmp_path / "block.json"
            block_file.write_text(json.dumps(block_payload), encoding="utf-8")

            unk_payload = make_base_payload()
            unk_payload["synthetic"] = False
            unk_file = tmp_path / "unknown.json"
            unk_file.write_text(json.dumps(unk_payload), encoding="utf-8")

            out_dir = tmp_path / "nested" / "reports"

            r_pass = run_cli(
                ["--input", str(pass_file), "--strict", "--out-dir", str(out_dir)]
            )
            self.assertEqual(r_pass.returncode, 0, msg=r_pass.stderr)
            self.assertTrue((out_dir / "risk-budget-report.json").is_file())
            self.assertTrue((out_dir / "risk-budget-report.md").is_file())
            self.assertEqual(
                json.loads((out_dir / "risk-budget-report.json").read_text("utf-8"))["status"],
                "pass",
            )

            self.assertEqual(
                run_cli(["--input", str(block_file), "--strict"]).returncode, 1
            )
            self.assertEqual(
                run_cli(["--input", str(block_file)]).returncode, 0
            )
            self.assertEqual(
                run_cli(["--input", str(unk_file), "--strict"]).returncode, 2
            )
            self.assertEqual(
                run_cli(["--input", str(unk_file)]).returncode, 0
            )

    def test_cli_malformed_json_duplicate_keys_encoding_missing_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)

            # Missing file
            missing_path = tmp_path / "does-not-exist.json"
            res_missing = run_cli(["--input", str(missing_path)])
            self.assertEqual(res_missing.returncode, 2)
            self.assertNotIn(str(tmp_path), res_missing.stderr)
            self.assertNotIn("Traceback", res_missing.stderr)

            # Malformed JSON
            bad_json = tmp_path / "bad.json"
            bad_json.write_text("{not json", encoding="utf-8")
            res_bad = run_cli(["--input", str(bad_json)])
            self.assertEqual(res_bad.returncode, 2)
            self.assertNotIn(str(tmp_path), res_bad.stderr)

            # Duplicate JSON keys
            dup_json = tmp_path / "dup.json"
            dup_json.write_text('{"synthetic": true, "synthetic": true}', encoding="utf-8")
            res_dup = run_cli(["--input", str(dup_json)])
            self.assertEqual(res_dup.returncode, 2)
            self.assertIn("duplicate", res_dup.stderr.lower())

            # Non-standard NaN token
            nan_json = tmp_path / "nan.json"
            nan_json.write_text('{"nav": NaN}', encoding="utf-8")
            res_nan = run_cli(["--input", str(nan_json)])
            self.assertEqual(res_nan.returncode, 2)

            # Invalid UTF-8 bytes
            bad_utf8 = tmp_path / "bad-utf8.json"
            bad_utf8.write_bytes(b"\xff\xfe\xfd")
            res_utf8 = run_cli(["--input", str(bad_utf8)])
            self.assertEqual(res_utf8.returncode, 2)
            self.assertIn("utf-8", res_utf8.stderr.lower())

    def test_output_preflight_rejects_alias_symlink_nonregular_and_duplicate(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)

            # Input/output alias
            alias_dir = tmp_path / "alias"
            alias_dir.mkdir()
            alias_input = alias_dir / "risk-budget-report.json"
            alias_input.write_text(json.dumps(make_base_payload()), encoding="utf-8")
            res_alias = run_cli(["--input", str(alias_input), "--out-dir", str(alias_dir)])
            self.assertEqual(res_alias.returncode, 2)
            self.assertIn("aliases input", res_alias.stderr.lower())

            valid_input = tmp_path / "in.json"
            valid_input.write_text(json.dumps(make_base_payload()), encoding="utf-8")

            # Symlink target file
            sym_dir = tmp_path / "sym_target"
            sym_dir.mkdir()
            real_target = tmp_path / "real.json"
            real_target.write_text("existing", encoding="utf-8")
            (sym_dir / "risk-budget-report.json").symlink_to(real_target)
            res_sym = run_cli(["--input", str(valid_input), "--out-dir", str(sym_dir)])
            self.assertEqual(res_sym.returncode, 2)
            self.assertEqual(real_target.read_text(encoding="utf-8"), "existing")

            # Symlink out-dir
            sym_out_dir = tmp_path / "sym_dir_link"
            sym_out_dir.symlink_to(alias_dir)
            res_sym_dir = run_cli(["--input", str(valid_input), "--out-dir", str(sym_out_dir)])
            self.assertEqual(res_sym_dir.returncode, 2)

            # Non-regular existing file (directory at destination path)
            nonreg_dir = tmp_path / "nonreg"
            nonreg_dir.mkdir()
            (nonreg_dir / "risk-budget-report.md").mkdir()
            res_nonreg = run_cli(["--input", str(valid_input), "--out-dir", str(nonreg_dir)])
            self.assertEqual(res_nonreg.returncode, 2)

            # Duplicate destination preflight unit check
            dup_dir = tmp_path / "dup_dest"
            dup_dir.mkdir()
            same_dest = dup_dir / "same.txt"
            with self.assertRaises(check.OutputSafetyError):
                check._preflight_destinations(
                    valid_input,
                    dup_dir,
                    [("a", same_dest, b"1"), ("b", same_dest, b"2")],
                )

    def test_staging_failure_preserves_existing_outputs_and_cleans_temp(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            in_file = tmp_path / "in.json"
            in_file.write_text(json.dumps(make_base_payload()), encoding="utf-8")
            out_dir = tmp_path / "out"
            out_dir.mkdir()
            json_dest = out_dir / "risk-budget-report.json"
            md_dest = out_dir / "risk-budget-report.md"
            json_dest.write_text("OLD_JSON", encoding="utf-8")
            md_dest.write_text("OLD_MD", encoding="utf-8")

            real_mkstemp = tempfile.mkstemp
            calls = {"count": 0}

            def fail_second_mkstemp(*args, **kwargs):
                calls["count"] += 1
                if calls["count"] == 2:
                    raise OSError("disk full")
                return real_mkstemp(*args, **kwargs)

            with mock.patch.object(check.tempfile, "mkstemp", side_effect=fail_second_mkstemp):
                with self.assertRaises(check.OutputSafetyError) as ctx:
                    check.write_reports_atomic(in_file, out_dir, '{"new":1}\n', "# New\n")
            self.assertEqual(ctx.exception.partial_replaced, [])
            self.assertEqual(json_dest.read_text(encoding="utf-8"), "OLD_JSON")
            self.assertEqual(md_dest.read_text(encoding="utf-8"), "OLD_MD")
            # No leftover .tmp files
            self.assertEqual(sorted(p.name for p in out_dir.iterdir()), [
                "risk-budget-report.json",
                "risk-budget-report.md",
            ])

    def test_replace_failure_cleans_remaining_temp_and_reports_partial(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            in_file = tmp_path / "in.json"
            in_file.write_text(json.dumps(make_base_payload()), encoding="utf-8")
            out_dir = tmp_path / "out"
            out_dir.mkdir()

            real_replace = os.replace
            calls = {"count": 0}

            def fail_second_replace(src, dst):
                calls["count"] += 1
                if calls["count"] == 2:
                    raise OSError("simulated replace failure")
                return real_replace(src, dst)

            stderr_buf = io.StringIO()
            stdout_buf = io.StringIO()
            with (
                mock.patch.object(check.os, "replace", side_effect=fail_second_replace),
                mock.patch.object(sys, "stderr", stderr_buf),
                mock.patch.object(sys, "stdout", stdout_buf),
            ):
                rc = check.main(["--input", str(in_file), "--out-dir", str(out_dir)])

            self.assertEqual(rc, 2)
            self.assertIn("partial replacement", stderr_buf.getvalue().lower())
            self.assertIn("risk-budget-report.json", stderr_buf.getvalue())
            self.assertNotIn(str(tmp_path), stderr_buf.getvalue())
            # Second temp file must be cleaned up; only the first replaced file remains
            self.assertEqual([p.name for p in out_dir.iterdir()], ["risk-budget-report.json"])


if __name__ == "__main__":
    unittest.main()
