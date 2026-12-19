# Company Screen (grouped `where`, flat-AND comparison, and paging)

A self-contained, offline-by-default recipe for `POST /v1/screen` across plain HTTP,
TypeScript (`@invinite-org/data-api-client`) and Python (`invinite-data-api`).

Every runner starts a local `127.0.0.1` stub (`stub-server.mjs`) by default — no API key
is required and there is no fallback to production.

## Fixtures

| File | Purpose |
| --- | --- |
| [`fixtures/grouped-where.json`](fixtures/grouped-where.json) | Canonical Task 1 grouped `where` query (`and` + nested `or` on the `ttm` rail; percentages are percentage points). |
| [`fixtures/flat-and.json`](fixtures/flat-and.json) | Separately labeled legacy flat-AND (`filters`) comparison: every filter must match, so it is revenue AND net margin only — it cannot express the grouped query's `net margin OR revenue growth` branch. |
| [`fixtures/invalid-mixed.json`](fixtures/invalid-mixed.json) | Invalid request combining `filters` and `where` (HTTP 400 `invalid_parameter`, 0 credits). |
| [`fixtures/invalid-depth.json`](fixtures/invalid-depth.json) | Invalid depth-4 `where` tree (rejected locally by both SDKs and rejected with HTTP 400 `invalid_parameter` over raw HTTP). |

## SDK version pinning

> **Pre-publish note:** Until Task 1 publishes the grouped-`where` SDK release to npm and PyPI
> (`pnpm sdk:publish <version>` in `invinite-data-api`), `package.json` and `requirements.txt`
> point to the local generated SDK trees in `../../invinite-data-api/sdks/data/{typescript,python}`.
> Replace both with the exact published version pin once released.

## Run offline (default, local stub)

### HTTP and TypeScript

```bash
cd company-screen
pnpm install
pnpm run run:http
pnpm run run:ts
pnpm test
```

### Python

```bash
cd company-screen
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python py_screen.py
.venv/bin/python -m unittest discover -s test -v
```

## What is verified

1. `POST /v1/screen` sends `limit` and `cursor` in the query string, never inside the JSON body.
2. Page 2 replays the exact same canonical grouped `where` body as Page 1 with `cursor=<next_cursor>`,
   stopping at the terminal page (`has_more: false`).
3. Emitted wire bodies are compared, not just TypeScript/Pydantic type signatures: HTTP and TypeScript
   send `fixtures/grouped-where.json` / `fixtures/flat-and.json` byte-for-byte as parsed JSON; the Python
   SDK sends the same keys plus the two schema defaults it serializes (`include_delisted: false`,
   `max_period_age_months: 18`), which equal the server defaults and do not change the result.
4. `invalid-depth.json` is rejected locally by both SDKs and returns HTTP 400 `invalid_parameter`
   with `X-Credits-Charged: 0` over raw HTTP; `invalid-mixed.json` preserves both keys on the wire
   and returns HTTP 400 `invalid_parameter` with `X-Credits-Charged: 0`.

## Opt-in live run (authorized only, capped at 2 pages)

Never run live calls without explicit authorization. The runners read only the shell environment
(`.env.example` lists the two variables; nothing loads a `.env` file): export `INVINITE_DATA_API_KEY`
(and optionally `INVINITE_DATA_API_BASE_URL`) and pass `--live`. One live run per language sends two
grouped pages and one flat page (3 × 5 base credits) plus the two invalid requests, which are refused
with `400` before any charge:

```bash
INVINITE_DATA_API_KEY=... node http-screen.mjs --live
INVINITE_DATA_API_KEY=... node ts-screen.ts --live
INVINITE_DATA_API_KEY=... .venv/bin/python py_screen.py --live
```
