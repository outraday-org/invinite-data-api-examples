# Pi Financial Agent

Replace the three fixed terminal demonstrations with one small, interactive Pi research agent. Users ask their own financial questions; Pi uses local research skills and the read-only Invinite Data MCP tools available to the example.

## Baseline before Task 1

`financial-agent/` shipped separate NVIDIA, Microsoft and Apple demo commands. The standard Pi CLI could chat but was not wired to the example's data tools. The pinned Pi SDK, an authenticated MCP transport and an earnings skill already existed. The demo-specific evidence modules, exact reads and answer tests were not a general agent.

## Result

`npm run agent` launches a fresh local conversation. Free-form filing questions go through the same Pi session and read-only Data MCP connection. A local `SKILL.md` describes how to research and cite a filing; adding another reviewed skill does not require adding a case runner. The existing earnings skill remains available as content for later tool coverage, not an advertised live workflow. Old demo code is retired; historical evidence stays in the task records or Git history. Offline acceptance is verified; the new live workflow has not been smoke-tested.

## Architecture Decisions

| Decision | Rationale |
| --- | --- |
| Use the existing Pi SDK and a minimal terminal loop | One local session, no custom TUI, new orchestration SDK or hosted agent service. |
| Start with read-only filing search and read | Sufficient for a useful general workflow; open-ended does not mean unrestricted tools. |
| Use the existing Data MCP transport | Preserve credential isolation, cancellation and timeout handling. No REST escape route or second connector. |
| Keep research instructions in project skills | Method is reusable across issuers and periods; skill text cannot grant tool access. |
| Keep only generic regression tests | Verify real orchestration boundaries without maintaining issuer-specific golden outputs. |

## Dependency Graph

```text
Existing Pi SDK + Data MCP transport + project skill directory
  ↓
Task 1: Interactive research agent and retirement of fixed demo paths
```

## Preflight Gate

None. The task reuses code already in this project; it does not depend on completing the Apple live-demo task.

## Task Summary

| # | Task | Dependencies | Status |
| --- | --- | --- | --- |
| 1 | [Build the minimal general-purpose Pi agent](X-1-build-general-pi-agent.md) | None | Done — offline verified |

## Code Reuse

| Existing code | Reuse |
| --- | --- |
| [`src/pi-session.ts`](../../src/pi-session.ts) | Session creation, isolated settings and credentials, cancellation and injectable transport; replace fixed prompts and generated per-company tools. |
| [`src/data-transport.ts`](../../src/data-transport.ts) | Streamable HTTP MCP discovery, invocation and cleanup; retain read-only schema validation, remove the case-specific exact REST branch. |
| [`src/filing-tool-contract.json`](../../src/filing-tool-contract.json) | Existing contracts for general filing search/read, not a source of issuer- or version-specific defaults. |
| [`skills/earnings-insight/SKILL.md`](../../skills/earnings-insight/SKILL.md) | Existing `SKILL.md` layout and reusable research guidance. |

## Deferred / Follow-Up Work

- Additional MCP tool families, live earnings skill activation, a polished TUI, saved history, exports, alerts and scheduled tasks.
- Record a new personal-account clip only after a real free-form run is verified. Implementation, recording and publishing are separate actions.
