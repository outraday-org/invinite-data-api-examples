# Company Screen, Matrix & Bulk Metrics Screener

A self-contained, offline-by-default recipe for:
- **Local screening with incremental updates** (`own_screener.py` using `client.load_bulk("metrics", ...)`),
- **Manual incremental updates without `load_bulk`** (`update_by_hand.py` using `BulkDataApi` + pandas),
- **Server-side screening comparison** (`screen_on_server.py` using `POST /v1/screen`), and
- **Grouped `where`, mixed periods, flat-AND comparison, and Matrix** (`http-screen.mjs`, `ts-screen.ts`, `py_screen.py`).

Every runner starts a local `127.0.0.1` stub (`stub-server.mjs`) by default — no API key
is required and there is no fallback to production. Offline runs print `"mode": "stub"`
with synthetic records; opt-in live runs print `"mode": "live"`.

## Build your own screener (bulk metrics vs `POST /v1/screen`)

| Script | What it shows | When to use |
| --- | --- | --- |
| [`own_screener.py`](own_screener.py) | Loads the latest Screener metrics table in one `client.load_bulk("metrics", ...)` call, filters (net margin > 20%, YoY revenue growth > 10%, P/E < 25) and prints top 20, refreshes explicitly (`max_age=0` → `df.attrs["invd"]["kind"] == "update"`), and repeats for a historical `as_of` date on a distinct file path without P/E (valuation fields are latest-close only). Keeps 10-digit CIKs as strings and honors `max_credits` after polling. | Custom multi-column formulas, full-universe rankings/percentiles, >30 columns, or point-in-time backtests. |
| [`update_by_hand.py`](update_by_hand.py) | Reads the saved `export_id`, requests `update_of`, polls until ready, enforces `max_credits` after polling, and applies the delta by `cik` in pandas in the 3 contract steps (including no-op and removal-only updates). Documents all 7 points of the update contract. | Implementing incremental updates in another language or database (DuckDB, Postgres, SQLite). |
| [`screen_on_server.py`](screen_on_server.py) | Answers the exact same 3 conditions with `POST /v1/screen` and prints credits. | A few conditions + sort + top 20–200 rows (5 credits/page, no local file or merge). |

### The 7 update contract points

1. **What you send:** `update_of` = the `export_id` of the last export you applied (server reuses its columns, basis, companies, and `include_delisted`).
2. **What you get:** only changed rows (`kind: "update"`, filename `invinite-metrics-changes-…`; can have zero data rows).
3. **Whole rows:** every changed company arrives as a complete row with every column, not a cell diff.
4. **How to apply:** leading `change` column — `upsert` replaces or appends by `cik`; `remove` deletes by `cik` (missing `cik` is a no-op). Order does not matter; each `cik` appears once.
5. **How to go on:** save the new `export_id` as your next `update_of` (skipping days still works; re-applying is idempotent).
6. **What it costs:** 1 credit per 1,000 values of `upsert` rows (min 5); 0 `upsert` rows = 0 credits; `remove` rows are free.
7. **Its limits:** today's values only (not `as_of` or `from`/`to`), your own finished `metrics` export ≤ 60 days old (else 400 `update_base_unusable`). Price-based fields change daily — keep them in a separate small full export.

## Fixtures

| File | Purpose |
| --- | --- |
| [`fixtures/grouped-where.json`](fixtures/grouped-where.json) | Single-period grouped `where` query (`and` + nested `or` on `ttm`; percentages are percentage points). |
| [`fixtures/flat-and.json`](fixtures/flat-and.json) | Separately labeled legacy flat-AND (`filters`) comparison: every filter must match. |
| [`fixtures/mixed-and.json`](fixtures/mixed-and.json) | Mixed-period AND screen: annual revenue > $10B, quarterly `growth_total_revenue:yoy` > 20 points, TTM net margin > 15 points; three revenue columns side by side sorted on annual revenue desc. |
| [`fixtures/mixed-and.expected.json`](fixtures/mixed-and.expected.json) | Synthetic offline stub response for `mixed-and.json` (`SYN1` only; `default_basis`, `period_ends`, three distinct revenue values and `value_flags`). |
| [`fixtures/mixed-or.json`](fixtures/mixed-or.json) | Mixed-period OR paging control: same three leaves under `or` plus bare `ratio_net_margin_pct` column. |
| [`fixtures/mixed-or.expected.json`](fixtures/mixed-or.expected.json) | Two-page synthetic stub response (`limit=2`): Page 1 yields `SYN1` and `SYN2` (`period_ends.quarterly: null`, absent quarterly value); Page 2 yields `SYN3` (`ratio_net_margin_pct: 0` retained); `SYN4` is excluded by the 18-month Screen age limit. |
| [`fixtures/mixed-matrix.expected.json`](fixtures/mixed-matrix.expected.json) | Synthetic offline stub response for `GET /v1/metrics/matrix` across `SYN1..SYN4` (`SYN4` retains its stale `2024-01-31` quarterly period in Matrix). |
| [`fixtures/invalid-mixed.json`](fixtures/invalid-mixed.json) | Invalid request combining `filters` and `where` (HTTP 400 `invalid_parameter`, 0 credits). Mixed periods do not allow combining `filters` and `where`. |
| [`fixtures/invalid-depth.json`](fixtures/invalid-depth.json) | Invalid depth-4 `where` tree (rejected locally by both SDKs and HTTP 400 `invalid_parameter` over raw HTTP). |
| [`fixtures/invalid-duplicate-effective.json`](fixtures/invalid-duplicate-effective.json) | Invalid mixed request projecting the same effective `(field, basis)` twice (`{ field: "is_total_revenue", basis: "ttm" }` plus bare `"is_total_revenue"` under `basis: "ttm"`; HTTP 400 `invalid_parameter`, 0 credits). |
| [`fixtures/invalid-unrecognized-pin.json`](fixtures/invalid-unrecognized-pin.json) | Invalid mixed request using `"default"` as a wire pin basis (the TypeScript and Python SDKs reject it locally; over HTTP it answers 400 `invalid_parameter` with 0 credits). |
| [`fixtures/refusals.expected.json`](fixtures/refusals.expected.json) | What each refused request says: `code`, `action`, `retryable` and the JSON Pointer of every issue, equal over HTTP, TypeScript and Python. |
| [`fixtures/roundtrip.json`](fixtures/roundtrip.json) | Shared metrics update round-trip vector (`A + U = B` by `cik`) served by `stub-server.mjs` and verified by `test/test_bulk_screener.py`. |

## Mixed-period key rules

- **Points vs fractions**: Screen and Matrix express percentages and growth in **percentage points**
  (`20` means `20%`, matching `0.2` in Sheets `=DATA.SCREEN(...)` and `0.20` from `/v1/metrics` growth).
- **Colon-bearing keys with period pins**: in `POST /v1/screen`, pass `{ "field": "growth_total_revenue:yoy", "basis": "quarterly", ... }`
  as JSON objects; in `GET /v1/metrics/matrix`, append `@basis` to the metric key (`growth_total_revenue:yoy@quarterly`) and encode via `URLSearchParams` / SDK parameters.
- **Query-only paging controls**: always send `limit` and `cursor` in the query string, never inside the JSON body. Replay the **exact same POST body** on Page 2; changing any period pin invalidates the cursor (`400 cursor_mismatch`, 0 credits).
- **Exact GET Matrix shape**:
  ```text
  /v1/metrics/matrix?company=AAPL,MSFT&basis=ttm&metrics=is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue
  ```

## SDK version pinning

`package.json` (`^20.1.0`) uses the published TypeScript Data SDK for the Screen/Matrix example, and
`requirements.txt` (`invinite-data-api[bulk]>=21.0.0,<22.0.0`) installs the Python Data SDK v21 with
the optional `[bulk]` DataFrame/Parquet extra (`pandas` + `pyarrow`) required by `load_bulk`.
`pnpm install` and `pip install -r requirements.txt` fetch them from npm and PyPI.

## Reading a refusal

A refused request answers `application/problem+json`. Decide on `code` and `action` (`edit`, `discover`, `wait`,
`authenticate`, `ask`, `stop`), never on a sentence. `retryable` is about the unchanged request. Each entry of `errors`
names one problem with a JSON Pointer `path` such as `/where/and/0` and a `remedy`. Keep members you do not know.

- TypeScript: `const problem = await toApiError(error)`.
- Python: `problem = as_api_error(exc)` from `invinite_data_api.errors`.

## Run offline (default, local stub)

### HTTP and TypeScript

```bash
cd company-screen
pnpm run run:http
pnpm run run:ts
pnpm test
```

### Python

```bash
cd company-screen
.venv/bin/python own_screener.py
.venv/bin/python update_by_hand.py
.venv/bin/python screen_on_server.py
.venv/bin/python py_screen.py
.venv/bin/python -m unittest discover -s test -v
```

## What is verified

1. `POST /v1/screen` sends `limit` and `cursor` in the query string, never inside the JSON body.
2. Page 2 replays the exact same POST body as Page 1 with `cursor=<next_cursor>`, stopping at the terminal page (`has_more: false`); changing any pin while reusing a cursor fails with `400 cursor_mismatch` and `X-Credits-Charged: 0`.
3. Emitted wire bodies and decoded Matrix query strings are compared across HTTP, TypeScript SDK, and Python SDK (not just type signatures); every leaf, column, and sort pin is asserted on the wire so a dropped override fails the suite.
4. Mixed-period rows preserve `default_basis`, `period_ends` (`null` for unavailable bases), absent missing numeric values, real `0` values, and `field@basis` keys in `values` and `value_flags`.
5. Invalid fixtures (`invalid-mixed`, `invalid-depth`, `invalid-duplicate-effective`, `invalid-unrecognized-pin`) return HTTP 400 `invalid_parameter` with `X-Credits-Charged: 0`; both SDKs reject depth-4 trees locally, and the invalid pin is sent over raw HTTP so local SDK rejection cannot hide the server response. All three clients read the same `code`, `action` and issue paths, and both SDKs keep members of a problem they do not know.

## Opt-in live run (authorized only, capped at 2 pages)

Never run live calls without explicit authorization. The runners read only the shell environment
(`.env.example` lists the two variables; nothing loads a `.env` file): export `INVINITE_DATA_API_KEY`
(and optionally `INVINITE_DATA_API_BASE_URL`) and pass `--live`:

```bash
INVINITE_DATA_API_KEY=... node http-screen.mjs --live
INVINITE_DATA_API_KEY=... node ts-screen.ts --live
INVINITE_DATA_API_KEY=... .venv/bin/python py_screen.py --live
INVINITE_DATA_API_KEY=... .venv/bin/python own_screener.py --live
INVINITE_DATA_API_KEY=... .venv/bin/python update_by_hand.py --live
INVINITE_DATA_API_KEY=... .venv/bin/python screen_on_server.py --live
```
