# Reverse DCF Valuation Calculator (Offline)

An offline, pure Python 3.12+ standard-library CLI calculator that answers a single valuation question:

> **Given today's share price, balance-sheet net debt, an explicit 5-year free-cash-flow (FCF) margin path, a discount rate, and a terminal growth rate, what 5-year revenue CAGR is the market pricing in?**

## Synthetic, Offline & Non-Executing Notice

- **Synthetic demo fixture:** [`example.json`](example.json) uses an invented demo company (`Meridian Sensor Systems AG`, ticker `DEMO-MERIDIAN`) marked with `"synthetic": true`. It is not real market data, not an actual portfolio holding, and never evidence for another company.
- **Strictly offline:** [`model.py`](model.py) uses only the Python 3.12+ standard library, makes zero network calls, and invents no API endpoints.
- **Manually invoked research control:** This calculator is an opt-in, manually invoked offline research tool—it is not loaded or enforced by the pinned `portfolio-agent` runtime. Outputs belong in supplementary research notes, not new packet actions or contract fields, and never execute trades, update spreadsheets, or authorize publication.

## Model Specification

### 1. Enterprise Value & Unit Normalization

Both `units.currency` and `units.price_currency` must be 3-letter uppercase ASCII ISO currency codes and must match exactly (implicit FX conversion is rejected with `unit_mismatch`). Monetary and share scales must each be one of `ones`, `thousands`, `millions`, or `billions`.

Market capitalization is normalized into `units.monetary_scale` before computing Enterprise Value:

$$\text{Market Cap} = \text{share\_price} \times \text{shares} \times \frac{\text{scale}(\text{share\_scale})}{\text{scale}(\text{monetary\_scale})}$$

$$\text{EV} = \text{Market Cap} + \text{net\_debt}$$

### 2. 5-Year Explicit FCF & Gordon Growth Terminal Value

For a candidate 5-year revenue CAGR $g$ (decimal, e.g. `0.05` for `5%`), base revenue $\text{Rev}_0$, explicit yearly FCF margins $m_1, \dots, m_5$, discount rate $r$, and terminal growth rate $g_t$ (requiring $r > g_t$):

$$\text{Rev}_t = \text{Rev}_0 (1 + g)^t, \qquad \text{FCF}_t = \text{Rev}_t \cdot m_t \qquad (t = 1, \dots, 5)$$

$$\text{PV}_{\text{explicit}} = \sum_{t=1}^{5} \frac{\text{FCF}_t}{(1 + r)^t}$$

$$\text{TV}_5 = \frac{\text{FCF}_5 (1 + g_t)}{r - g_t}, \qquad \text{PV}_{\text{terminal}} = \frac{\text{TV}_5}{(1 + r)^5}$$

$$\text{Total PV}(g) = \text{PV}_{\text{explicit}} + \text{PV}_{\text{terminal}}$$

### 3. Solver, Guards & Status Taxonomy

- **Margin sign-change guard:** Year-5 FCF margin must be strictly positive (`m_5 > 0`). Ignoring zero margins, negative FCF margins are permitted only before the first positive margin; any negative margin after a positive margin is rejected as `invalid_input` (`ambiguous_margin_path`) so $\text{Total PV}(g) - \text{EV}$ has at most one sign change for $1 + g > 0$.
- **Bracketed bisection:** Solves $\text{Total PV}(g) = \text{EV}$ over $g \in [-50\%, +200\%]$ (`min_growth = -0.50`, `max_growth = 2.00`, `tolerance = 1e-9`, `max_iterations = 200`).
- **Relative residual check:** A candidate root is accepted only when $\frac{|\text{Total PV}(g) - \text{EV}|}{\text{EV}} \le 10^{-6}$ (`residual_tolerance = 1e-6`); otherwise the solver reports `no_solution` (`residual_not_met`).
- **Named report statuses:**
  - `solved`: All required inputs are valid and a unique implied revenue CAGR within `[-50%, +200%]` met the residual tolerance. (`data_completeness` is `"complete"` only when `synthetic` is explicitly boolean and all 7 required `sources` entries have non-blank `label`, valid `as_of` dates not after `as_of_date`, and `reference`.)
  - `unknown`: One or more required fields are missing, `null`, boolean-typed instead of numeric, or non-finite. Missing data is never guessed or backfilled.
  - `invalid_input`: Schema, type, date, currency/unit mismatch, range, rate (`discount_rate <= terminal_growth`), non-positive EV/revenue/price/shares/terminal margin, or `ambiguous_margin_path` violation.
  - `no_solution`: Inputs are valid, but the target EV falls outside `[-50%, +200%]` (`target_below_lower_bound` or `target_above_upper_bound`) or failed the relative residual check (`residual_not_met`).
- **CLI exit codes:**
  - `0`: Report rendered cleanly (or non-strict mode).
  - `1`: `--strict` was set and `status != "solved"` or `data_completeness != "complete"`.
  - `2`: CLI usage error, unreadable/non-UTF-8/malformed/duplicate-key JSON, or output file write error.

## Quickstart Commands

Run from the `invinite-data-api-examples` repository root:

```sh
# 1. Default Markdown report on the synthetic example
python3 research-data/reverse-dcf/model.py --input research-data/reverse-dcf/example.json

# 2. Strict JSON report (exits 1 unless status == "solved" and data_completeness == "complete")
python3 research-data/reverse-dcf/model.py --input research-data/reverse-dcf/example.json --json --strict

# 3. Write structured JSON and Markdown reports atomically to disk
python3 research-data/reverse-dcf/model.py \
  --input research-data/reverse-dcf/example.json \
  --out-json /tmp/reverse-dcf-report.json \
  --out-md /tmp/reverse-dcf-report.md \
  --strict

# 4. Run the unit test suite
python3 -m unittest discover -s research-data/reverse-dcf -p "test_*.py" -v
```

## Reproducible Sensitivity Example (`example.json`)

Running `python3 research-data/reverse-dcf/model.py --input research-data/reverse-dcf/example.json` on the synthetic **Meridian Sensor Systems AG (`DEMO-MERIDIAN`)** fixture (`as_of_date: 2026-03-31`):

- **Inputs:** Share price `84.00 USD`, `50.00` million shares (`4,200.00 USD` million market cap), `300.00 USD` million net debt (`4,500.00 USD` million Enterprise Value), `1,200.00 USD` million base revenue, 5-year FCF margins `[18%, 19%, 20%, 21%, 22%]`, base discount rate `9.00%`, base terminal growth `2.50%`.
- **Base result:** **4.88%** implied 5-year revenue CAGR (`1,066.46 USD` million explicit PV + `3,433.54 USD` million terminal PV = `4,500.00 USD` million total PV; terminal value share **76.30%**).

### Sensitivity Table (Implied 5Y Revenue CAGR)

| Discount Rate \ Terminal Growth | 1.50% | 2.00% | 2.50% | 3.00% | 3.50% |
| --- | ---: | ---: | ---: | ---: | ---: |
| 7.00% | 0.24% | -1.48% | -3.35% | -5.42% | -7.72% |
| 8.00% | 4.09% | 2.61% | 1.01% | -0.72% | -2.61% |
| 9.00% | 7.59% | 6.28% | 4.88% | 3.38% | 1.77% |
| 10.00% | 10.82% | 9.64% | 8.40% | 7.08% | 5.67% |
| 11.00% | 13.85% | 12.78% | 11.65% | 10.46% | 9.21% |

At the exact same `84.00 USD` share price and `2.50%` terminal growth rate, moving the discount rate from `7.00%` to `11.00%` shifts the market-implied 5-year revenue CAGR by 15 percentage points—from **-3.35%** to **11.65%**.

## Related Agent Rule

For the standalone manually invoked valuation rule used in paper portfolio research workflows, see [`portfolio-agent/skills/reverse-dcf-valuation/SKILL.md`](../../portfolio-agent/skills/reverse-dcf-valuation/SKILL.md).
