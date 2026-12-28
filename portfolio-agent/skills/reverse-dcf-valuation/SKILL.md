---
name: reverse-dcf-valuation
description: Document market-implied growth expectations via Reverse DCF before proposing an entry or addition; treat missing inputs as unknown and never execute trades.
version: 1
---

# Reverse DCF Valuation Skill

Use this manually invoked, offline public skill before proposing any **entry** (`entry`) or **addition** (`add`) in a paper portfolio research workflow.

- `entry` and `add` are workflow labels, not new packet actions.
- This skill is an opt-in offline research control—it is not loaded or enforced by the pinned `portfolio-agent` runtime.
- Record all Reverse DCF outputs in supplementary research notes, not new contract fields.
- This check complements and preserves all existing bear/base/bull valuation, evidence, cash, sizing, exposure, and owner-approval gates.

## Mandatory Pre-Entry / Pre-Addition Valuation Expectation Check

1. **Run the offline Reverse DCF calculator first**
   - Execute `python3 research-data/reverse-dcf/model.py --input <case-json> --json --strict` (or produce an equivalent auditable JSON report with the same inputs, units, and dated sources).
   - Review both the structured JSON output and the Markdown sensitivity table before drafting an `entry` or `add` proposal.

2. **Document market-implied expectations in the thesis research note**
   - Record all of the following with explicit currency and scale units:
     1. **Market value bridge:** dated share price (`price_date`), share count, net debt, and resulting Enterprise Value.
     2. **Model inputs:** base revenue, explicit 5-year FCF margin path, discount rate, and terminal growth rate.
     3. **Implied result & sensitivity:** solved 5-year implied revenue CAGR, explicit-vs-terminal PV share, and the discount-rate × terminal-growth sensitivity range.
     4. **Source lineage:** `label`, `as_of`, and `reference` for every required input (`share_price`, `shares`, `net_debt`, `revenue`, `fcf_margins`, `discount_rate`, `terminal_growth`).

3. **Treat missing or unverified data as `unknown` (fail closed)**
   - If any required input (price, shares, net debt, base revenue, FCF margins, discount rate, terminal growth) is missing, unverified, or has mismatched currency or units, classify valuation expectations as **`unknown`**.
   - NEVER guess, backfill, silently convert currencies without a sourced FX rate, or invent API endpoints to fill missing numbers.
   - Distinguish **`invalid_input`** (invalid rates such as `discount_rate <= terminal_growth`, non-positive EV or terminal margin, unit/currency mismatch, date errors, or ambiguous margin sign path) from **`no_solution`** (target EV outside the solver bracket or failed relative residual check). Record the exact reason code.
   - Stop on any unsolved, incomplete (`data_completeness != "complete"`), unverified, or failed run (exit code `1` or `2` under `--strict`).
   - A synthetic result (`"synthetic": true`) is for demonstration only, never evidence for another case.
   - A complete solve is **not** an approval; existing bear/base/bull valuation, evidence, cash, sizing, exposure, and owner-approval gates still apply.

4. **Interpretation & counter-case discipline**
   - Compare the implied 5-year revenue CAGR against documented historical revenue growth and stated business assumptions; flag ambitious expectations explicitly rather than assuming a low multiple means undervaluation.
   - Note sensitivity to the discount rate and the terminal value share of total PV so reviewers see how fragile or robust the implied growth expectation is.

5. **Non-executing & privacy boundary**
   - Reverse DCF output informs a supplementary research note for human/owner review only; it never places a broker order, updates a spreadsheet, or authorizes publication.
   - Public demonstrations and tests MUST use invented demo companies only (`"synthetic": true`), never private holdings or live account snapshots.
