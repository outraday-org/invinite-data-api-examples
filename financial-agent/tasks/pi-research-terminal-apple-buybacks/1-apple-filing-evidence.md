# Find and verify the two Apple passages

> **Status: TODO**

## Goal

Return two independently typed, source-derived facts for the existing Pi terminal. Fail closed if either expected passage cannot be identified.

## Prerequisites

None. Reuse the implemented [`microsoft-evidence.ts`](../../src/microsoft-evidence.ts) workflow pattern and [`FilingTransport`](../../src/filing-evidence.ts).

## Current Behavior

Apple has two verified SEC originals. Search hit coverage and valid selectors in Data MCP have not been tested for this case.

## Desired Behavior

Two targeted `search_filings` calls find exact Apple documents and resolve their version/block selectors; two `read_filing` calls return and verify their passages. A hit/snippet alone is never a verified fact.

## Requirements

1. Pin CIK `0000320193`, accession and each form. Case A: `0000320193-25-000055`, 8-K Exhibit 99.1, [original exhibit](https://www.sec.gov/Archives/edgar/data/320193/000032019325000055/a8-kex991q2202503292025.htm) – additional board authorization **up to $100B**, May 1, 2025. Verify the exhibit passage, not the item heading. Case B: `0000320193-25-000057`, 10-Q [original](https://www.sec.gov/Archives/edgar/data/320193/000032019325000057/aapl-20250329.htm) – Note 7: **$48.3B for 208M shares**, six months ended March 29, 2025. Do not select the cash-flow statement's differently defined repurchase payments or the subsequent authorization passage in the same 10-Q.
2. Copy the existing bounded search/read and cancellation conventions. Resolve selectors from verified search results, not guessed hard-coded offsets. Check identity and source links before passing evidence onward; derive metric, amount and reporting period from the exact selected text, using known values as assertions, never fallbacks. If the exhibit cannot be read through MCP, report that gap; do not silently substitute a fixture, SEC link or independent live fetch and call it MCP evidence.
3. Keep each kind explicit (`authorization` with ceiling and announcement date vs. `repurchased` with amount and covered period). Keep fixture data minimal, SEC-attributed and visibly offline; no raw captured responses or secrets. Test wrong entity/form/accession/scope, missing or ambiguous passage, wrong period, alternative `$49.504B` cash-flow value, failure/cancellation, and both links. Do not calculate a spend-to-authorization ratio.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `financial-agent/src/apple-buyback-evidence.ts` and `.test.ts` sibling | Create | Two searches/reads and validation, reusing current transport |
| `financial-agent/src/apple-buyback-fixture.ts` | Create | Small SEC-derived offline mock payloads |

## Acceptance Criteria

- Both displayed facts derive from the two validated passages. Tests prove missing, wrong or partial evidence cannot produce a complete answer.
- Offline tests use no model, live API or credentials; output preserves units, periods and original attribution.
