# Risk Budget Stress Check (`portfolio-agent/risk-budget/`)

Offline, deterministic portfolio risk-budget and stress-loss checker using Python 3.12+ standard library only. This is a manually invoked, offline research control (`entry` and `add` are workflow labels, not new packet actions); keep results in supplementary research notes rather than new contract fields, and preserve all bear/base/bull valuation, evidence, cash, sizing, exposure, and owner-approval gates.

Before proposing an **entry** (`entry`) or **addition** (`add`), this CLI evaluates the proposed buy against three explicit ceilings:
1. **Single-position weight** (`max_position_weight`),
2. **Manual risk-tag exposure** (`max_tag_exposure` and optional per-tag overrides in `tag_limits`), and
3. **Deterministic portfolio stress loss** across explicit per-position scenario drawdowns (`max_portfolio_stress_loss`).

It reports before/after metrics and the exact **maximum allowed buy amount** (`max_allowed_buy`) under all limits combined, and fails closed to `unknown` whenever required scenario data is missing or invalid.

> **Synthetic demonstrations only:** Input JSON must explicitly set `"synthetic": true`. All bundled fixtures use invented company names and `DEMO-` symbols — never real holdings or private portfolio snapshots. This tool computes a deterministic risk ceiling only; it is not a cash, leverage, position-count, or trade-execution check.

## Start Commands

Run from the repository root (`invinite-data-api-examples`) with Python 3.12+:

### 1. Print the before/after Markdown report for the bundled synthetic fixture

```bash
PYTHONDONTWRITEBYTECODE=1 python3 portfolio-agent/risk-budget/check.py
```

### 2. Output strict JSON to stdout

```bash
PYTHONDONTWRITEBYTECODE=1 python3 portfolio-agent/risk-budget/check.py --json
```

### 3. Write both JSON and Markdown reports atomically to a temporary directory

```bash
PYTHONDONTWRITEBYTECODE=1 python3 portfolio-agent/risk-budget/check.py \
  --input portfolio-agent/risk-budget/example.json \
  --out-dir /tmp/risk-budget-demo
```

This writes:
- `/tmp/risk-budget-demo/risk-budget-report.json`
- `/tmp/risk-budget-demo/risk-budget-report.md`

### 4. Enforce strict exit codes (`0` = `pass`, `1` = `block`, `2` = `unknown`)

```bash
PYTHONDONTWRITEBYTECODE=1 python3 portfolio-agent/risk-budget/check.py --strict
```

Without `--strict`, the CLI exits `0` on any completed evaluation (`pass`, `block`, or `unknown`) and `2` on unreadable/malformed JSON or unsafe output destinations.

### 5. Run the unit test suite

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s portfolio-agent/risk-budget -p "test_*.py" -v
```

## Input Schema Summary (`schema_version: 1`)

- `schema_version`: integer `1`.
- `synthetic`: must be boolean `true`.
- `currency`: 3-letter ASCII uppercase code (e.g. `"USD"`).
- `nav`: finite number `> 0`.
- `scenarios`: non-empty list of unique scenario names.
- `limits`:
  - `max_position_weight`: finite fraction in `(0, 1]`.
  - `max_tag_exposure`: finite fraction in `(0, 1]`.
  - `tag_limits` (optional): per-tag fraction overrides in `(0, 1]`.
  - `max_portfolio_stress_loss`: finite fraction in `(0, 1]`.
- `positions`: list of existing positions (`id`, `symbol`, `name`, `market_value >= 0`, `risk_tags`, and `scenario_losses` covering every declared scenario in `[0, 1]`).
- `candidate`: proposed `entry` or `add` (`id`, `symbol`, `name`, `action`, `buy_amount > 0`, `risk_tags`, and `scenario_losses` covering every declared scenario in `[0, 1]`).

## Status Meanings

- **`pass`**: Input is valid and all post-trade position weight, risk-tag exposure, and portfolio stress-loss limits are satisfied.
- **`block`**: Input is valid, but one or more pre-existing or post-trade limits are breached. Check `max_allowed_buy` (floored in Markdown display; never rounded up) and `binding_constraints`, and always re-evaluate any resized buy.
- **`unknown`**: Input is invalid, incomplete, non-synthetic, or contains conflicting `add` metadata or missing scenario losses. All metrics and caps are `null` and no correlations or loss probabilities are invented.

## Rules & Public Skill

- Deterministic rule specification: [`rules.md`](rules.md)
- Companion public agent skill: [`../skills/risk-budget/SKILL.md`](../skills/risk-budget/SKILL.md)
