# Run the Apple case in Pi

> Historical record: the demo command below was retired. See [`npm run agent`](../../README.md#run-it) for the current entry point.

> **Status: BLOCKED** — offline command verified; the bounded live search did not locate the pinned 8-K exhibit on an incomplete results page.

## Goal

One new example command in the existing terminal answers the Apple question and shows both sources without claiming this repo is a general research agent.

## Prerequisites

[Task 1](X-1-apple-filing-evidence.md). Follow the [Microsoft demo handoff](../pi-research-terminal-microsoft/X-3-demo-and-editorial-handoff.md) for recording hygiene.

## Current Behavior

`pi-session.ts` already runs bounded NVIDIA/Microsoft workflows. `demo-microsoft.ts` has a thin entry; `microsoft-run.ts` validates before rendering. No Apple entry or output exists.

## Desired Behavior

`npm run demo:apple-buybacks` in `financial-agent/` uses the existing Pi flow, with the usual offline mode and opt-in live behavior. Output makes the answer visible at a glance and contains the exact source for each row.

## Requirements

1. Add the Apple workflow to `pi-session.ts`: discover the two sources, read exactly the selected passages, then stop. Reuse shared session/provider, key loading, bounded calls, abort and sanitization. No second CLI framework or free-form tool catalogue. Follow the Microsoft runner pattern: terminal facts are formed from validated evidence, not from unchecked assistant text.
2. Render `New authorization (up to) · $100B · May 1, 2025` and `Actual repurchases · $48.3B · six months ended Mar 29, 2025`, with the exact source of each. Explain that the latter predates the new authorization. Preserve narrow-terminal readability without truncating links silently. Report a missing source as incomplete; never present fallback values as a successful live run. Add colocated tests for complete and incomplete paths, fact/period labels and redaction.
3. Document offline vs live invocations, and preserve the existing NVIDIA and Microsoft commands. Run the existing offline tests during implementation. Live verification requires separate approval; verify both real MCP reads and report gaps without substitution. Then prepare the shot list: question → Pi finding sources → two dated rows and their links. No recording, publishing or PR without separate authorization.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `financial-agent/src/pi-session.ts` | Extend | Use existing session lifecycle for the Apple case |
| `financial-agent/src/apple-buyback-run.ts`, `apple-buyback-run.test.ts`, `demo-apple-buybacks.ts` | Create | Case runner, offline verification and thin command entry (all under `financial-agent/src/`) |
| `financial-agent/package.json`, `financial-agent/README.md` | Extend | Command, scope and reproducible demo |

## Acceptance Criteria

- Clean checkout can run the offline Apple case with no credentials. It visibly labels offline mode, preserves both periods and includes both original sources.
- Existing Pi cases still work; a failed/partial Apple read cannot print a complete answer or leak credentials, headers, raw provider traces or local paths.
- Handoff distinguishes offline proof, live verification state and clip status. Copy asserts live Data API coverage only after a successful approved run.

## Findings

### Offline verification

- From a fresh scratch copy of `src`, `package.json`, `package-lock.json`, and `tsconfig.json` (no `.env`, both API key variables unset), `npm ci --offline --ignore-scripts --no-audit --no-fund` succeeded. `npm run typecheck` passed and `npm test` passed **65/65** on Node 24.19.0. The suite includes NVIDIA/Microsoft regressions and Apple narrow output, partial results, cancellation and redaction.
- `npm run demo:apple-buybacks` exited 0 in the clean copy. It labelled itself offline, showed Pi's find/open events, printed the May 1 authorization and the six months ended March 29 repurchases, and linked both original SEC documents. Neither `npm run demo:nvidia` nor `npm run demo:microsoft` without flags allowed live calls.

### Live and clip status

- **Live verification blocked:** one approved attempt ran the CLI entry point with a local fetch audit (base `94eec9c` plus the uncommitted Apple implementation). It exited 1 after four MCP setup/discovery HTTP requests, zero filing searches or reads, and zero outbound model requests. The audit matched the full model URL and blocked Pi's beta Messages endpoint (`/v1/messages?beta=true`) locally. The app showed a sanitized refusal; no facts were printed. No charges were queried.
- **Approved retry:** the corrected audit matched the model origin and path. The CLI exited 1 with `Could not locate 8-K Exhibit 99.1 through Data MCP: Invalid credentials.` The audit observed four MCP setup/discovery HTTP requests, one filing search, zero exact reads, two model requests and zero locally blocked requests. No facts were printed, no REST or fixture substitution was used, and no charges were queried.
- **Approved run with updated credentials:** the first search no longer failed authentication. The CLI exited 1 with `Could not locate 8-K Exhibit 99.1 through Data MCP: The pinned filing was not found on the bounded search page, and the results are incomplete.` The audit observed four MCP setup/discovery HTTP requests, one filing search, zero exact reads, two model requests and zero locally blocked requests. No facts were printed and no charges were queried.
- **Current blocker:** the exhibit could not be located with the bounded search. An incomplete page does not establish that the exhibit is absent from the API. The workflow stopped before the 10-Q search or either read, so neither passage is verified live. Report any gap by source; never substitute a fixture or direct SEC fetch for a live MCP result.
- **Offline clip saved locally, not published:** `~/Movies/Pi Research Terminal/apple-buybacks-offline.mp4`. Rendered four scenes from the actual offline CLI output: question → finding both filings → opening the passages → both dated facts and full SEC links. All scenes are marked `OFFLINE DEMO · NOT LIVE` and identify the scripted model and SEC fixtures. The 14.5-second H.264 MP4 is 720 × 880, with the result held for 8.9 seconds. Reviewed all four scenes at 360 px and verified that all 435 encoded frames match them. No keys, headers, raw traces, account details or local paths appear in the clip.
- **No verified live clip.** Once both Data MCP reads are verified, a live clip must use the actual approved run, label any speed-up, and pass the same phone-width and privacy checks. Nothing was uploaded.
