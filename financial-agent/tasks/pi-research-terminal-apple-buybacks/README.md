# Pi Research Terminal · Apple buyback authorization vs. actual repurchases

**Question:** “Did Apple spend $100 billion on buybacks, or did its board only authorize that amount?” Extend the existing Pi example with one bounded, source-backed Apple case. This replaces the planned standalone Filing Radar demo for this post; it does not change the longer-term Alert Manager plan.

## Current State

The NVIDIA and Microsoft Pi cases are implemented and live verified. The Apple Pi command is implemented and verified offline against SEC-attributed fixtures. Both originals were checked, but live Data MCP verification is blocked: the bounded search did not locate the pinned 8-K exhibit on an incomplete results page.

## Target State

Pi asks the existing Data MCP transport to find and open the two right passages. The terminal prints two typed, source-linked facts: an additional authorization of up to $100B on May 1, 2025, and actual repurchases of $48.3B in the six months ended March 29, 2025. It does not interpret one as a fraction of the other.

## Architecture Decisions

| Decision | Rationale |
| --- | --- |
| Extend `financial-agent` | Reuse the two-stage Pi session, Data MCP transport and terminal conventions rather than make a standalone CLI. |
| Validate evidence before rendering | A plausible model sentence cannot substitute for an exact issuer, filing, passage, figure and period. |
| Separate offline and live evidence | Offline fixtures make tests deterministic; only a verified authorized live run demonstrates actual API coverage. |

## Preflight Gate

None. The [Microsoft case](../pi-research-terminal-microsoft/README.md) is already implemented. Live verification requires separately approved access.

## Dependency Graph

Existing Pi terminal → Task 1 (Apple evidence) → Task 2 (Pi run and demo handoff)

## Task Summary

| # | Task | Type | Dependencies | Est. Complexity |
| --- | --- | --- | --- | --- |
| 1 | [Find and verify the two Apple passages](X-1-apple-filing-evidence.md) | Data | None | Medium |
| 2 | [Run the Apple case in Pi](2-pi-terminal-and-demo.md) | Integration | 1 | Medium |

## Code Reuse

| Existing file | Use |
| --- | --- |
| [`src/filing-evidence.ts`](../../src/filing-evidence.ts), [`src/data-transport.ts`](../../src/data-transport.ts) | Typed tool transport, payload checks and safe failures |
| [`src/microsoft-evidence.ts`](../../src/microsoft-evidence.ts), [`src/microsoft-fixture.ts`](../../src/microsoft-fixture.ts) | Bounded search, exact read and offline fixture precedent |
| [`src/pi-session.ts`](../../src/pi-session.ts), [`src/microsoft-run.ts`](../../src/microsoft-run.ts), [`src/terminal-output.ts`](../../src/terminal-output.ts) | Pi lifecycle, answer generation and terminal rendering conventions |

## Deferred / Follow-Up Work

No standalone Radar, WebSocket, alerts, polling, general-purpose filing agent, or separate app. Posting and recording are separate actions.
