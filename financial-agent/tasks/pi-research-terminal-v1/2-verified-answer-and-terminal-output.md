# 2 · Verified answer and terminal output

> **Status: TODO**

## Goal

Turn the exact document block from Task 1 into a readable, evidence-backed terminal answer. Do not treat generated prose, a heading, or rounded display text as the data source.

## Prerequisites

Task 1's bounded adapter and fixture shape exist. Read the [pilot values](../../../filing-search/README.md#first-demo). This task does not require a live model or paid read to test.

## Current Behavior

Task 1 can deliver source evidence and tool events, but no validated result table or user-facing failure view.

## Desired Behavior

For the guided question, the answer view shows `NVIDIA | FY2026 | Reported total compensation (USD)`, the three matched executives, and the original SEC document URL. The view says why it cannot verify the result when the evidence is partial or refers to another measure.

## Requirements

1. Validate identity, accession, immutable version, table, column, fiscal year and currency before parsing rows. Extract the `Total` value for this fiscal year, accounting for merged cells or repeated year labels in the actual observed block format. Distinguish salary, stock awards and “compensation actually paid” from reported total compensation. Use the existing pilot as the offline acceptance oracle: Huang `$36,343,830`, Kress `$14,340,850`, Puri `$14,777,327`. Do not hardcode these values in the production renderer or treat successful parsing as proof the live document matches the fixture.
2. Use a typed verified/refused result. Reject missing or duplicate matches, ambiguous headers, unparseable amounts, incomplete evidence, wrong form, wrong issuer and wrong period. Keep exact dollar amounts in the model; formatting is presentation, not evidence. Preserve the document version and block in the result and render a public SEC URL derived from the verified filing origin. No unresolved or model-supplied link.
3. Display two compact real steps—finding the filing and opening the table—only on actual tool events, then produce three aligned rows and a plain-text citation. Provide a narrow/non-TTY rendering with no dropped rows; keep source URL copyable and usable without color. Sanitize terminal control characters in external text. Handle Ctrl-C and distinguish authentication, network failure and unverifiable evidence. Display no raw response body, secret or provider environment.
4. Co-locate parser and renderer tests. Include a realistic complete table and mutations for ambiguous year/header, partial result, wrong measure, duplicate rows and malicious control characters in display text. A fake harness run must drive the same reducer/renderer as live, not redraw canned output. Assert the exact three values and verified source identity. Include a narrow-width and color-disabled assertion.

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
