# 3 · Reproduce the Microsoft run and prepare the personal thread

> Historical record: the demo command below was retired. See [`npm run agent`](../../README.md#run-it) for the current entry point.

> **Status: DONE** — live run verified, clip local, thread drafted but not published.

## Goal

Produce one reproducible source-to-answer run and a short local recording for the personal account. The story is the change in comparison basis, not the availability of an API.

## Prerequisites

Tasks 1 and 2. Obtain separate explicit approval for live model/data spend and for local recording. The planning request does not approve any of those actions. Publishing and Git operations are not covered by this task.

## Current Behavior

Both original Microsoft annual reports have been checked for the three source figures. The comparison has not yet been reproduced through Pi. A report check, fixture run or successful NVIDIA run does not count as a Microsoft live run.

## Desired Behavior

A reader can reproduce the Microsoft case from the Examples README and use both original SEC links to check why the two comparisons differ. The recording shows the actual terminal result, without hiding which FY2024 figure is the comparable one.

## Requirements

1. In `financial-agent/README.md`, keep the existing setup and document `npm run demo:microsoft -- --live`, supported runtime, credential names (not values), actual data/model bounds and known failure states. Use a fresh checkout or clean scratch export of the exact source under test; run `npm ci` and offline `npm test` there. No build/lint/typecheck unless requested in that execution turn.
2. With approval, do one bounded live run. Record app revision, exact safe commands, observed request counts, evidence paths and what matched each SEC filing. Record observed charges only if available, separately from caps. If the run is blocked, record the exact blocker; do not retry without approval or call the task complete on fixture output alone.
3. With recording approval, capture a brief clip: open with “Down 10% or up 18%?”, show the real comparison, hold the result and both citations. Check at 360 px; label any speed-up and review every frame and caption for keys, raw responses, private prompts, account identifiers and terminal paths. Keep the clip local; do not check it into either repo or upload it by default.
4. Prepare four English X posts in the task findings. The thread must teach a reader who has never heard of a segment recast how to avoid this mistake: (1) lead with “Down 10% or up 18%?” and the actual clip; (2) show why comparing $44.589B to the $49.584B originally reported for FY2024 produces a misleading decline: Microsoft changed which activities belonged to the segment; (3) define “recast” in plain language (the same prior year shown using the new segment definition), show $37.813B → $44.589B and explain why +17.9% is comparable; (4) give the actionable rule: start with both years in the latest report’s comparison table and check the segment note before joining numbers across reports. Link both original filings; a verified public code link is optional. Give readers the complete lesson in the text, even without the clip. Use “I” for build details, `@invinite_data` if naming the API and 280 weighted characters per post (23 per URL). Keep this separate from official market coverage and do not mark it published without confirmation.

## Files to Create / Modify

| Path | Action | Purpose |
| --- | --- | --- |
| `financial-agent/README.md` | Modify | Reproducible command and limitations |
| This task, `## Findings` | Add | Run evidence, omission/blocker notes, clip location and draft thread |

## Acceptance Criteria

- Fresh setup and offline suite succeed; a separately approved live run proves the Microsoft path against both original filings, or task remains open with a specific blocker.
- Approved clip comes from the actual run, passes phone-width and privacy checks, and stays local.
- Thread is ready to copy when evidence is complete. Nothing is published or pushed by this task.

## Findings

### Clean setup and authorized live run

- Tested on Node `24.19.0` and npm `11.17.0`. Clean scratch export of `financial-agent/src`, `package.json`, `package-lock.json`, and `tsconfig.json`, with no `.env` copied. Base revision `adbb44dba339adb25da128d673ca4e23b11e700a` plus the uncommitted Microsoft implementation. From the package root, `shasum -a 256 src/* package*.json | shasum -a 256` fingerprint: `102ac5e7554527ae21d887dc0105509548a6136b7ee232d1db92ed7f784fe3ab`.
- `npm ci --offline --no-audit --no-fund` succeeded from cache; npm noted the blocked `protobufjs` postinstall. `npm test` passed **30/30** offline. No build, lint or typecheck was run.
- Reproduce with `npm run demo:microsoft -- --live`. The verification used the same entry point, `node --disable-warning=ExperimentalWarning --import "$AUDIT_PRELOAD" src/demo-microsoft.ts --live`, with an out-of-tree HTTP counter restricted to the configured origins. Credentials were passed by environment, not printed or copied. Exit status **0** on the first attempt.
- Observed **2 searches, 2 exact MCP reads, 3 model requests, 4 MCP setup/discovery HTTP requests, and 0 REST calls**. The Data price schedule implies 202 credits for successful search/read operations; actual debits and model charges were not queried.

| SEC filing | Selection verified in the live run | Operating income (USD) |
| --- | --- | ---: |
| [FY2024 10-K](https://www.sec.gov/Archives/edgar/data/789019/000095017024087843/msft-20240630.htm) | `d191daa0-fba6-5458-a445-350836c96938` / `b01337`, as originally reported | $49.584B (FY2024) |
| [FY2025 10-K](https://www.sec.gov/Archives/edgar/data/789019/000095017025100235/msft-20250630.htm) | `4fe9987e-a57a-596c-83f1-6a84a5ff1b91` / `b01181-b01217`, including recast disclosure `b01182` | $37.813B (FY2024 recast); $44.589B (FY2025) |

The terminal printed **+17.9% comparable growth** first and **−10.1% mixed basis — not comparable** second, with both SEC citations. No raw API traffic or model prose appeared.

### Local clip

`~/Movies/Pi Research Terminal/microsoft-intelligent-cloud-live.mp4`: 15.07 seconds, 720 × 880, H.264, no audio. Terminal scenes are rendered from the actual run's timestamped stdout, not from a fixture or a screen recording. Intervals between tool starts and result were preserved to frame precision; the result and both citations hold for 8 seconds. All four distinct scenes were visually checked at 360 px; all 452 encoded frames were checked against those scenes. No credentials, account identifiers, private prompts, raw payloads or terminal paths appear in the clip. Nothing was uploaded.

### Personal X thread draft (not published)

**1 · Attach the local clip** (188 weighted characters)

Down 10% or up 18%? Both numbers use Microsoft’s FY25 Intelligent Cloud operating income. The difference is which FY24 number you compare it with. I used a Pi terminal to check both 10-Ks.

**2** (212 weighted characters)

Microsoft reported $49.584B for FY24 and $44.589B for FY25. That looks like a 10.1% decline. But Microsoft changed which activities belonged to Intelligent Cloud. Those two figures don’t measure the same segment.

**3** (186 weighted characters)

A “recast” shows the same prior year using the new segment definition. The FY25 10-K puts both years on that basis: $37.813B in FY24 → $44.589B in FY25. That’s +17.9% comparable growth.

**4** (219 weighted characters)

Before joining numbers across reports, start with both years in the latest report’s comparison table and check the segment note. Here are the original filings:
FY24: https://www.sec.gov/Archives/edgar/data/789019/000095017024087843/msft-20240630.htm
FY25: https://www.sec.gov/Archives/edgar/data/789019/000095017025100235/msft-20250630.htm
