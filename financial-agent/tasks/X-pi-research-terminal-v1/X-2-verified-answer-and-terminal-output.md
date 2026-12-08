# 2 · Verified answer and terminal output

> **Status: DONE — offline acceptance verified**

## Goal

Turn the exact document block from Task 1 into a readable, evidence-backed terminal answer. Do not treat generated prose, a heading, or rounded display text as the data source.

## Prerequisites

Task 1's bounded adapter and fixture shape exist. Read the [pilot values](../../../filing-search/README.md#first-demo). This task does not require a live model or paid read to test.

## Current Behavior

Task 1 can deliver source evidence and tool events, but no validated result table or user-facing failure view.

## Desired Behavior

For the guided question, the answer view shows `NVIDIA | FY2026 | Reported total compensation (USD)`, the three matched executives, and the original SEC document URL. The view says why it cannot verify the result when the evidence is partial or refers to another measure.

## Requirements

1. Join the verified search citation to the returned version and exact block before parsing. Check issuer (NVIDIA, SEC CIK `1045810`), form, accession, primary filename, immutable version, and block. Within the Summary Compensation Table, resolve the `Total` column and the row's fiscal year, accounting for merged cells or repeated year labels in the observed block format. Require evidence that the units are USD dollars, not thousands or millions; missing or ambiguous units are not verified. Distinguish salary, stock awards and “compensation actually paid” from reported total compensation. Use the existing pilot as the offline acceptance oracle: Huang `$36,343,830`, Kress `$14,340,850`, Puri `$14,777,327`. Do not hardcode these values in the production renderer or treat a fixture pass as proof of the live document format.
2. Use a typed verified/refused result. Reject missing or duplicate matches (including duplicate rows for the same executive and fiscal year), ambiguous headers, unparseable amounts, incomplete evidence, wrong form, wrong issuer and wrong period. Keep exact dollar amounts in the result; formatting is presentation, not evidence. Preserve the document version and block. Render only the public SEC HTTPS URL that agrees with the verified primary filing origin, accession and filename; no unresolved or model-supplied link.
3. Display two compact real steps—finding the filing and opening the table—only on actual tool events, then produce three aligned rows and a plain-text citation on success. A failure shows a safe reason and exits nonzero; Ctrl-C never finalizes a successful view. Provide a narrow/non-TTY rendering with no dropped rows; keep source URL copyable and usable without color. Sanitize terminal control characters in external text. Display no raw response body, secret or provider environment.
4. Co-locate parser and renderer tests. Include a realistic complete table and mutations for ambiguous year/header, partial result, wrong measure or scale, wrong source URL, duplicate rows and malicious control characters in display text. A fake harness run must drive the same reducer/renderer as live, not redraw canned output. Assert the exact three values and verified source identity. Include a narrow-width and color-disabled assertion, and keep any visible fixture-run output explicitly labeled offline.

## Files to Create / Modify

| Path | Action | Purpose |
| --- | --- | --- |
| `financial-agent/src/compensation-table.ts` and co-located tests | Create | Typed result and source-backed parsing |
| `financial-agent/src/terminal-output.ts` and co-located tests | Create | Compact terminal view and failure states |
| `financial-agent/src/demo.ts` | Modify | Connect the real tool lifecycle to the verified display |

## Acceptance Criteria

- Offline tests prove the result contains the exact three values, FY2026 and the original SEC source.
- Wrong, incomplete or ambiguous evidence cannot render a successful answer, even if a model emits plausible values.
- The narrow, no-color output remains readable, no credentials leak and the process cancels cleanly.

## Findings — 2026-12-05

- `npm run typecheck` passed from `financial-agent/`; `npm test` passed all 20 network-free tests; `git diff --check` passed.
- The synthetic table exercises canonical ordered column labels, row locations and raw source spans. The parser joined the pinned search citation to the exact SEC block. It read FY2026 Total rows of $36,343,830 (Huang), $14,340,850 (Kress), and $14,777,327 (Puri), matching the pilot oracle. It preserved the immutable version, block and original SEC URL. Changing a fixture amount changed the output; model prose is not an input to the parser.
- The real Pi session, with both data and model calls mocked, drove the actual terminal handler. Tests covered progress, narrow (22 and 32 columns) and wide plain-text output, control-character stripping, wrong or partial evidence, ambiguous or duplicate rows, units, and cancellation (exit 130; no successful table).
- Fixture results did not prove the deployed document shape. [Task 3](X-3-live-run-and-demo-handoff.md#findings--2026-12-05) observed the three-year group layout, added a synthetic regression case, and verified the corrected parser against the exact live MCP block and original SEC table.
