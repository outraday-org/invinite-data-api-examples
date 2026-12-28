---
name: risk-budget
description: Require an offline Risk Budget & Stress Check (pass/block/unknown) before any proposed entry or addition; never executes trades.
version: 1
---

# Risk Budget & Stress Check Skill

Use this manually invoked, offline public skill before proposing any **entry** (`entry`) or **addition** (`add`) in a synthetic paper portfolio research workflow.

- `entry` and `add` are workflow labels, not new packet actions.
- This skill is an opt-in synthetic workflow—it is not loaded or enforced by the pinned `portfolio-agent` runtime and is not a signed-policy gate.
- Record all risk-budget outputs in supplementary research notes, not new contract fields.
- This check complements and preserves all existing bear/base/bull valuation, evidence, cash, sizing, exposure, and owner-approval gates.

## Mandatory Pre-Entry / Pre-Addition Risk-Budget Check

1. **Run the offline Risk Budget & Stress Check first**
   - From the `invinite-data-api-examples` repository root, execute:
     ```bash
     python3 portfolio-agent/risk-budget/check.py --input <path> --strict
     ```
     Optionally pass `--out-dir <dir>` to write `risk-budget-report.json` and `risk-budget-report.md` atomically, or `--json` for strict JSON stdout.
   - Check the strict exit code: `0` (`pass`), `1` (`block`), `2` (`unknown` or input/output error). A failed CLI invocation is never a `pass`.

2. **Enforce the three outcomes strictly**
   - **`unknown`** (exit `2`): **STOP / BLOCK** immediately. All metrics (`before`, `after`) and caps (`max_allowed_buy`, `max_allowed_buy_pct`) are `null` with empty `binding_constraints`. Report the exact missing, invalid, or conflicting scenario/input fields from `reasons`. Never guess, interpolate, average, or backfill missing scenario losses. Unsupported cases stay `unknown`.
   - **`block`** (exit `1`): **BLOCK** the requested size. Report the breached limits, `binding_constraints`, and floored `max_allowed_buy` (note: any pre-existing portfolio breach sets `max_allowed_buy` to `0.0`). Any resized proposal must stay `<= max_allowed_buy` and be re-run through `check.py` to achieve a fresh `pass`.
   - **`pass`** (exit `0`): Eligible for a synthetic demo paper proposal to proceed to human/owner review alongside the existing bear/base/bull valuation, evidence, cash, sizing, exposure, and owner-approval gates.

3. **Prohibit invented statistical models**
   - Scenario losses are explicit, deterministic per-position inputs in `[0, 1]` only.
   - Never invent correlations, covariance matrices, Value-at-Risk (VaR), or loss probabilities.

4. **Non-executing & synthetic-fixture privacy boundary**
   - Never relabel real holdings as `"synthetic": true`, never use a synthetic demo `pass` as clearance for real holdings, and never treat a risk ceiling as proof of funding (cash, leverage, or position-count eligibility).
   - Passing this check authorizes only a supplementary research note for human/owner review; it never places a broker order, mutates a portfolio sheet, or replaces an exact owner approval bundle.
   - Public demonstrations and tests MUST use invented demo companies only (`"synthetic": true`), never private holdings, real account identities, spreadsheet IDs/URLs, or credentials.

See [`../../risk-budget/rules.md`](../../risk-budget/rules.md) for the full deterministic rule specification and [`../../risk-budget/README.md`](../../risk-budget/README.md) for CLI usage and schema details.
