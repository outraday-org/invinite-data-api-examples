# Run the Apple case in Pi

> **Status: TODO**

## Goal

One new example command in the existing terminal answers the Apple question and shows both sources without claiming this repo is a general research agent.

## Prerequisites

[Task 1](1-apple-filing-evidence.md). Follow the [Microsoft demo handoff](../pi-research-terminal-microsoft/X-3-demo-and-editorial-handoff.md) for recording hygiene.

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
