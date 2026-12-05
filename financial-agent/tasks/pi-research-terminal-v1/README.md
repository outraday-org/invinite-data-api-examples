# Pi Research Terminal v1

Build one standalone terminal example that answers a real question with the exact evidence needed to check the answer: **What did NVIDIA report as FY2026 total compensation for Jensen Huang, Colette Kress and Ajay Puri?** A search result is not the answer. The payoff is a usable terminal that shows the three reported totals and links to the original table.

## Current State

The [project plan](../../README.md) and [earnings skill](../../skills/earnings-insight/SKILL.md) exist. There is no runnable package, Pi session or terminal renderer in `financial-agent/`. The [filing-search pilot](../../../filing-search/README.md) documents a verified December 2 API read and the exact NVIDIA source. It does not establish that the Pi workflow or the MCP passage format has been verified for this example. The API repository's tool snapshot describes `search_filings` and `read_filing`; confirm the served schemas and payloads during Task 1.

## Target State

A fresh Examples checkout can install a pinned project package, run network-free tests, and—with explicitly configured read-only data and model credentials—run one bounded Pi prompt locally. Its final terminal view displays three evidence-backed USD totals, FY2026, and the original SEC hyperlink as text. It refuses to guess on a partial or wrong source. The documented evidence and a captured real run support the first personal project thread; a fixture run does not qualify as a live demo.

## Architecture Decisions

| Decision | Rationale |
| --- | --- |
| One runnable TypeScript package in `financial-agent/` | No parent checkout, dashboard, backend, or globally installed Pi required. |
| One guided case, not a financial chatbot | Proves the complete research path and gives the demo a clear finish. |
| Pi SDK + two read-only filing capabilities | Pi owns session and tool events. Search and exact document read are the only financial data capabilities. No shell, filesystem editing, extensions, arbitrary URLs or write tools. |
| MCP-first, bounded REST fallback | Use MCP for search and try the pinned document/block read. If MCP cannot provide the complete table, use the authorized immutable-version REST door for that block only. Do not retry denied access over another route. |
| Verified rows, not generated numbers | Extract and validate the retrieved table; render those rows and their citation. The model's prose is not proof of a number. |
| Live reads opt-in | Fixtures are the default test input. Live calls have per-run bounds and distinct reported failure states. |

## Dependency Graph

```text
1. Run Pi with bounded filing tools and prove the source path
   -> 2. Validate the table and render a usable terminal answer
      -> 3. Reproduce the live run and prepare the recording
```

## Preflight Gate

None. Live credentials, permitted access and the deployed tool contract are execution-time checks, not another tasklist's deliverable.

## Task Summary

| # | Task | Dependencies | Complexity |
| --- | --- | --- | --- |
| 1 | [Pi session and filing evidence](1-pi-session-and-filing-evidence.md) | None | Medium |
| 2 | [Verified answer and terminal output](2-verified-answer-and-terminal-output.md) | 1 | Medium |
| 3 | [Fresh-checkout run and demo handoff](3-live-run-and-demo-handoff.md) | 2 | Low |

## Code Reuse

| Existing source | Use |
| --- | --- |
| [Filing Search README](../../../filing-search/README.md) | Canonical pilot question, accession, document version, block and comparison values. Do not fork a separate collection of expected facts. |
| [Pi SDK documentation](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md) | Confirm version-specific registration and event APIs; use the SDK rather than writing another agent loop. |
| [Data MCP docs](https://data.invinite.com/docs/mcp-server) and [immutable document API](https://data.invinite.com/docs/get--_v1_document-versions_%7Bversion_id%7D) | Served tool discovery and precise-source read contract. The example must not import code from a sibling repository. |

## Deferred / Follow-Up Work

- General interactive research, model/provider comparison, polished TUI, chat persistence, web app, and deployment.
- Microsoft segment recast and one verified completed earnings call, in later iterations after the first real demo. Do not ship forecast or DCF tooling in v1.
- Release/publishing and X posting require separate approval. No recording with credentials or raw tool traces in view.
