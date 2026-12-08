# 3 · Fresh-checkout run and demo handoff

> Historical record: the demo command below was retired. See [`npm run agent`](../../README.md#run-it) for the current entry point.

> **Status: DONE — clean live run, SEC comparison and local clip verified**

## Goal

Make the first runnable project example independently reproducible and prepare one evidence-backed clip for the project thread. No posting or public release in this task.

## Prerequisites

Tasks 1 and 2, explicit authorization for the bounded live model/data smoke, and an approved public SEC source. If live access or recording approval is missing, record the exact blocker. The live acceptance remains open rather than being replaced with an offline success.

## Current Behavior

The guided demo can be tested locally, but its documented setup and a full live run from a clean environment are not yet proven.

## Desired Behavior

A new reader can use the project README to install, configure and run the real demo, and can check every shown value against the original filing. The clip shows a genuine execution and has no secrets or unapproved data.

## Requirements

1. Write a short quickstart: supported Node/npm versions, `cd financial-agent`, `npm ci`, `npm test`, and `npm run demo:nvidia -- --live`. Document the supported model/provider, required credential/configuration *names*, how they are loaded, and the data request/credit bound separately from model usage. Describe failure states and that there is no fixture fallback for live runs. Do not copy real operator configuration, private host details or model traces into the repo.
2. Reproduce in a clean checkout or scratch export with only documented setup. Run offline tests and one explicitly approved live run. Open the public [NVIDIA DEF 14A](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000036/nvda-20260512.htm) and independently check the displayed fiscal period, Summary Compensation Table `Total` measure, USD values and original link. Record date, exact commands without credentials, app revision, observed tool path (MCP-only or fallback), what matched and blockers in the task findings. Where available, record observed data charges separately from the documented bound. Do not call a fixture or setup failure a live pass.
3. Prepare one short recording from the actual run: start with the question or visible answer, show the search-to-table turn, and hold the final table and source long enough to read. Label any speed-up and check the clip at phone width. Inspect every frame, captions, and files intended for handoff for tokens, headers, auth screens, raw tool traces and private terminal identity. Keep raw recordings local; note the approved clip location without checking assets in by default. No X post, upload or git push.
4. Prepare a four-beat thread outline with the real question, visible result, why a passage hit is not a full table, and the original source or working public code link. Use actual measured output and only name limitations that change how the answer should be interpreted. Fold explanatory content into this case rather than writing another standalone product lesson.

## Files to Create / Modify

| Path | Action | Purpose |
| --- | --- | --- |
| `financial-agent/README.md` | Modify | Reproducible usage, limitations and verified status |
| This task's `## Findings` | Add when run | Commands, evidence, readiness/blockers and four-beat thread outline |
| Reviewed recording (local; not committed by default) | Prepare | Editorial handoff |

## Acceptance Criteria

- Fresh setup, offline tests and one approved live run are demonstrated; absent access leaves the live gate open.
- The three values and original SEC table match. The showable clip comes from the real run and passes privacy and readability review.
- The README clearly distinguishes what ran, what is limited, and what remains planned. Nothing was published by the task.

## Findings — 2026-12-05

- User approved one bounded live run and a local recording. From a clean scratch export of the app at worktree base `696fe5b` plus uncommitted changes (combined `shasum -a 256 package.json package-lock.json tsconfig.json src/* | shasum -a 256`: `230099da660a296a0618d34d8be88016cea3e72bcbd69d16b29758805368b780`), `npm ci --offline --no-audit --no-fund`, `npm run typecheck`, and `npm test` passed (20 tests before the live attempt). Documented environment variables were supplied to the live process only; no key values were displayed.
- Authenticated Streamable HTTP `initialize` and `tools/list` succeeded; HTTP 200 on catalog discovery and both filing tools matched the checked-in schemas and annotations. No filing tool was invoked during this preflight. The [deployed OpenAPI](https://api.data.invinite.com/docs/json) reported 100 credits for `searchFilings` and 1 for `getDocumentVersion`. Actual charges were not observed.
- `npm run demo:nvidia -- --live` exited **1** after **6.8 seconds**. The timed terminal capture showed the NVIDIA prompt, `Finding the filing…`, then `Could not verify compensation: Filing evidence is incomplete.` No `Opening the table…`, totals, or source link were printed. No exact-block payload or safe operator detail distinguishing search coverage, citation absence, or missing evidence was captured. Root cause is not confirmed.
- Independent comparison: direct SEC HTML download returned HTTP 403, but WebFetch retrieved the same original SEC URL. Its Summary Compensation Table explicitly labels `Fiscal Year` and `Total ($) (3)`; the 2026 rows show Huang $36,343,830, Kress $14,340,850, and Puri $14,777,327, with no different scale stated. This verifies the expected source values, not the terminal output.
- After the run, fixed an offline-reproduced issue where an early hit without the required citation could hide a later citable hit on the same page. Added distinct safe messages for incomplete search, missing block citation, and Pi ending without evidence. Bounds are unchanged. `npm run typecheck`, `npm test` (21 tests), and `git diff --check` passed afterward. The change is not yet verified live.
- **Second authorized attempt:** In a new clean export at the same base with the search correction (combined app SHA-256 `4148fe5ade131071d42b8c2f8d66426a997376da4ef6673e91e1e885d3995d29`), `npm ci --offline --no-audit --no-fund`, `npm run typecheck`, and all 21 offline tests passed. `npm run demo:nvidia -- --live` exited **1** after **7.8 seconds**. Terminal output showed both real progress steps, then `Could not verify compensation: The evidence is not the Summary Compensation Table with an unambiguous Total column.` No figures or success citation were printed.
- Allowlisted response metadata confirmed that `search_filings` returned HTTP 200: 10 hits for the expected accession and version, including a pinned block citation. The page reported `has_more=true` and coverage `partial` (`held_gap`). No later page was requested. `read_filing` also returned HTTP 200; its MCP `structuredContent.data` contained the exact version and block with 15 structured rows. The REST fallback was not used. Neither tool response included `X-Credits-Charged`; actual charges remain unobserved.
- **Root cause and fix:** With additional approval, one exact `read_filing` block read (documented 1 credit; no search or model call) showed the three-year section title and repeating 2026-name / 2025-title / 2024-blank row groups. The parser now recognizes that exact layout without forward-filling an ambiguous FY2026 label. It still requires unique name, year and Total columns, unscaled USD, and the original source. A synthetic regression fixture preserves the observed layout and tests invalid groups without storing a raw response.
- **Verified clean run:** New scratch export at base `696fe5b` plus the parser correction (combined app SHA-256 `515c885a26a8c13bbb2d8977c169a8002a5a7f1dc51cdeb23218446b51f14ff7`). `npm ci --offline --no-audit --no-fund`, `npm run typecheck`, and all 22 offline tests passed. `npm run demo:nvidia -- --live` exited **0** after **6.6 seconds**. The first page had 10 matching hits, including the pinned block citation, despite partial index coverage and another page being available. The only document read used MCP and returned the exact version and block with 15 structured rows. No pagination or REST fallback ran. Documented cost was 101 data credits plus separate model usage; the MCP HTTP responses did not expose actual charges.
- **Independent SEC comparison:** The successful terminal view showed FY2026, the reported `Total` measure in USD, Huang $36,343,830, Kress $14,340,850, Puri $14,777,327, and the same original SEC URL checked above. Each displayed value matched the SEC table, not a model response or an offline fixture.
- **Local clip:** `~/Movies/pi-research-terminal-v1-nvidia-2026-12-05.mp4` is an 11.12-second, 1080×1200 H.264 recording reconstructed from the real terminal's timed output. It begins at the question, preserves the actual search-to-table timing without speed-up, and holds the answer for six seconds. Reviewed all four distinct frames at 390px width and checked a decoded frame after encoding. The three rows and citation were readable; no keys, headers, raw traces, auth screens, or private terminal identity appeared. Timed captures and intermediate frames stayed local. No upload, post, commit, or release was made.

## Four-beat thread outline

1. **Question:** What did NVIDIA report as FY2026 total compensation for Jensen Huang, Colette Kress and Ajay Puri? Show the question from the actual run.
2. **Answer:** After 6.6 seconds, the run displayed Huang $36,343,830, Kress $14,340,850, and Puri $14,777,327. These are reported totals, not the separate “compensation actually paid” measure.
3. **Why open the table:** The first search page cited the right proxy even though index coverage was partial. A hit locates a disclosure; the exact version and table block establish the year, measure, units, and rows.
4. **Check the source:** Link the [original SEC proxy](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000036/nvda-20260512.htm) and point readers to the Summary Compensation Table and its `Total ($)` column.
