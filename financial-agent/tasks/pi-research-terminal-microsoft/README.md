# Microsoft Intelligent Cloud · Pi Research Terminal follow-up

> Historical record: the demo command below was retired. See [`npm run agent`](../../README.md#run-it) for the current entry point.

Build one more reproducible research case for the personal X series: **Did Microsoft’s Intelligent Cloud operating income fall 10% or rise 18%?** The lesson is that the comparison basis can change the conclusion even when all three numbers are reported correctly.

This tasklist belongs to the standalone `financial-agent/` project. Run it from the Examples repository root, on its own branch when execution starts. No Invinite app dependency, cross-checkout code import, or Convex tooling is needed.

## Current State

The NVIDIA demo and its verified local recording are documented in the Examples repo, which already has the merged standalone package at `adbb44d` (PR #4). The Microsoft case is the next personal project thread. The three figures were checked in Microsoft’s original [FY2024 annual report](https://www.microsoft.com/investor/reports/ar24/index.html) and [FY2025 annual report](https://www.microsoft.com/investor/reports/ar25/index.html), and the [clean Microsoft Pi run](X-3-demo-and-editorial-handoff.md#findings) verified the same comparison against both SEC filings. The clip is local and the thread is drafted, not published.

| Filing and reporting basis | Fiscal period | Intelligent Cloud operating income |
| --- | --- | ---: |
| FY2024 as originally reported | FY2024 | USD 49,584 million |
| FY2025 report, prior year recast | FY2024 | USD 37,813 million |
| FY2025 report, same basis as the prior column | FY2025 | USD 44,589 million |

## Target State

From the same standalone package, `npm run demo:microsoft -- --live` performs a fixed, bounded evidence retrieval, validates both reports and the three values, computes the two changes, and shows the comparable result first. A local recording and four-post draft show what the terminal does with the different bases. The general-purpose agent is not a prerequisite.

## Architecture Decisions

| Decision | Rationale |
| --- | --- |
| One fixed Microsoft question beside the NVIDIA case | Extends the public example without inventing a general financial agent or choosing an arbitrary document. |
| Compare reports, not the latest value for a fiscal year | Two FY2024 values are both correct on their respective bases. Source identity and basis travel together. |
| Exact filing evidence and deterministic arithmetic | Model prose and search previews are not evidence. Fail closed if either filing’s evidence is incomplete or ambiguous. |
| Reuse the Pi package and safety bounds | No second tool stack, no extra runtime, no ambient model features, no imports from other checkouts. |
| Local, opt-in live proof | Fixtures develop and guard the code; only an approved real run can qualify a project clip. |

## Dependency Graph

```text
Landed Examples PR #4 (NVIDIA baseline)
  -> 1. Pin and verify both source reports
     -> 2. Compare the bases and render the answer
        -> 3. Reproduce the live run and prepare the personal thread
```

## Preflight Gate

**None.** No unimplemented upstream tasklist. At execution start verify the Examples checkout contains the already-landed NVIDIA baseline and follow that repo's workflow. Deployed data access and clip approval are execution-time checks, not proven by a file probe.

## Task Summary

| # | Task | Type | Dependencies | Est. Complexity |
| --- | --- | --- | --- | --- |
| 1 | [Pin and verify both source reports](X-1-microsoft-filing-evidence.md) | Data / Pi | None | Medium |
| 2 | [Compare the bases and render the answer](X-2-compared-answer-and-terminal.md) | Terminal | 1 | Small |
| 3 | [Reproduce the live run and prepare the personal thread](X-3-demo-and-editorial-handoff.md) | Repro / editorial | 1, 2 | Small |

## Code Reuse

| Existing source (Examples repo) | Use |
| --- | --- |
| [`financial-agent/src/pi-session.ts`](../../src/pi-session.ts) | Extend the existing bounded Pi session, event subscription and resource restrictions. |
| [`financial-agent/src/data-transport.ts`](../../src/data-transport.ts) and [`filing-evidence.ts`](../../src/filing-evidence.ts) | Reuse exact selection, authenticated transport, safe failures and guards; extract only truly common helpers. |
| [`financial-agent/src/nvidia-run.ts`](../../src/nvidia-run.ts) and [`terminal-output.ts`](../../src/terminal-output.ts) | Reuse terminal I/O and safe display conventions; keep the domain-specific outputs separate. |
| [NVIDIA clean run findings](../pi-research-terminal-v1/X-3-live-run-and-demo-handoff.md) | Repeat the bounded and verified clean-run process; do not reuse NVIDIA as Microsoft evidence. |

## Deferred / Follow-Up Work

- General-purpose agent, arbitrary symbols, multi-period segment history, dashboards, data/backfill work and further personal or official posts.
- Git commit/push/PR and publication are separately authorized actions. No real credentials, private traces, or recording files in either repo.
