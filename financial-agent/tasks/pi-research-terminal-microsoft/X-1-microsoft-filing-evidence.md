# 1 · Pin and verify both Microsoft source reports

> **Status: DONE**

## Goal

Extend the existing Pi demo with one bounded, read-only Microsoft case that hands the application the FY2024 as-reported and FY2025 recast/comparable source evidence. Match filings and reporting bases before accepting any amounts.

## Prerequisites

The already-landed NVIDIA standalone package. Task work targets `financial-agent/`. Use the original public [FY2024 10-K](https://www.sec.gov/Archives/edgar/data/789019/000095017024087843/msft-20240630.htm) and [FY2025 10-K](https://www.sec.gov/Archives/edgar/data/789019/000095017025100235/msft-20250630.htm) as the acceptance oracle. No live or billable calls are authorized by the plan itself. If a first source-mapping check needs a paid request, obtain separate approval and record the bound before running it.

## Current Behavior

`filing-evidence.ts`, `data-transport.ts` and `pi-session.ts` are scoped to NVIDIA’s proxy and its single table. Microsoft’s underlying reports have been checked, but no Microsoft immutable version, exact block ID, or deployed response shape is inferred from that check. Filing Search hits can be partial; the NVIDIA parser is not an income-statement parser.

## Desired Behavior

A fixed Pi prompt can retrieve appropriate exact evidence for Microsoft (CIK `789019`, form `10-K`) without exposing a generic search or arbitrary page-fetch tool to the model. A typed verified result contains three exact USD amounts with report identity, fiscal period, reporting basis, immutable filing version, selected table block(s) and original SEC URL. Otherwise it returns a named refusal.

## Requirements

1. Pin CIK `789019` and the two primary filings: accession `0000950170-24-087843` (`msft-20240630.htm`, filed 2024-07-30) and `0000950170-25-100235` (`msft-20250630.htm`, filed 2025-07-30). For the guided demo use one bounded lexical `search_filings` per filing with ticker `MSFT`, `10-K`, the exact filing day, and the Intelligent Cloud operating income query. Match citations to the pinned reports; a heading or snippet is a locator, not evidence. Load the exact selection with `read_filing` using `version_id`, `blocks` and `detail=detailed`. For separately authorized operator mapping only, use `GET /v1/filings/{accession}?expand=documents` to resolve the primary immutable version and `GET /v1/document-versions/{version_id}/sections` to locate the table and relevant context. Do not silently call these if the demo fails. Record observed selectors, schema and limits in findings. Refuse missing coverage, incomplete or truncated evidence and unknown blocks rather than substituting an earnings release or expanding the search automatically.
2. Reuse the pinned MCP tool contract and transport. Permit same-selection immutable REST `GET /v1/document-versions/{version_id}` only for an observed MCP **representation** limitation, not wrong identity, missing upstream facts, denial, entitlement, rate limit, timeout or transport failure. Scope the URL to the configured Data origin and the exact verified block(s); no arbitrary fetch or cross-checkout imports. Limit each run to **two searches, two exact MCP document reads, and at most two conditional REST block requests**; one of each per filing, limited discovery, no retries. Preserve the existing hard three model-request cap by using at most two sequential fixed-field tools (e.g. discover both, then open both), with no by-symbol parameters. Reuse cancellation, deadlines, isolated in-memory session, empty resource loader and suppressed raw/model output. Determine credit costs from the actual contract separately; call count is not a credit estimate.
3. Normalize evidence into three distinct rows: FY2024 original from FY2024 10-K; FY2024 recast from FY2025 10-K; FY2025 as reported from FY2025 10-K. Validate issuer, accession, primary filename, immutable version, block and source URL; exact `Intelligent Cloud` segment and `Operating Income`, currency and source units, fiscal periods ending in June, and the disclosed revised segment basis for both values in the FY2025 report. Check context in the text if table headings alone are ambiguous. Reject partial tables, multiple plausible tables or rows, missing or contradictory year/units/basis and wrong measures (e.g. revenue, Microsoft Cloud, Azure growth or consolidated operating income). Parse exact integers; scale USD millions to dollars explicitly and safely. Verified contents, not hardcoded values or model output, feed Task 2.
4. Add offline fixtures with realistic structured data and explicit source metadata. Include both valid layouts (year columns and any distinct observed segment table layout), and mutations for swapped filings, wrong issuer/dates, wrong block/version/SEC origin, periods for the same name on different bases, currency/units, clipped data and missing recast evidence. Exercise partial and duplicate Pi calls, the actual caps and cancellation, and absence of paid calls in tests. Preserve regression coverage for NVIDIA, its pin and refusal semantics. No broad tool routing or new framework.

## Files to Create / Modify

All paths below are relative to the Examples repository root.

| Path | Action | Purpose |
| --- | --- | --- |
| `financial-agent/src/microsoft-evidence.ts` and co-located tests/fixtures | Create | Two pinned source selections, typed evidence and normalization |
| `financial-agent/src/pi-session.ts` and co-located tests | Extend | Reuse the bounded session with only the fixed Microsoft tools for this case |
| `financial-agent/src/data-transport.ts`, `filing-evidence.ts` and co-located tests | Modify only as needed | Share domain-neutral transport/validation seams without loosening NVIDIA |

## Acceptance Criteria

- Offline evidence matches exactly USD **49,584m original FY2024**, **37,813m recast FY2024**, and **44,589m FY2025**, all under the intended segment and measure, with the two correct SEC sources. No success on ambiguous or partial evidence.
- Tests demonstrate bounded operations, proper cancellation and no implicit paid traffic. The Microsoft case cannot execute arbitrary model-selected URLs or operations.
- Findings distinguish verified filing facts, offline evidence shape, any observed live API response, and remaining gaps. Live demo publication still requires Task 3.

## Findings

- `git merge-base --is-ancestor adbb44d HEAD` passed. `npm --prefix financial-agent test` passed 27 tests (22 NVIDIA/baseline and five Microsoft); `git diff --check` passed.
- The original Invinite marketing notes corroborate the three amounts and two SEC citations. The authorized Data-only probe found seven FY2024 and eight FY2025 exact-filing hits. Both pages had partial coverage (`held_gap`) but positively cited the pinned table. Partial or absent evidence cannot authorize a read; a positive locator on an incomplete index still requires a complete exact read.
- FY2024 primary version `d191daa0-fba6-5458-a445-350836c96938`, `b01337`, SEC p. 92: rows grouped by measure, USD millions. FY2025 primary version `4fe9987e-a57a-596c-83f1-6a84a5ff1b91`, `b01181-b01217`: contiguous 37-block selection; `b01181` describes the segment operating income measure, `b01182` discloses the recast, and `b01217` gives the segment-grouped USD millions table on p. 84. Both reads used MCP `response_format: "detailed"`, not `detail`. Both fixtures follow the observed layout, with synthetic non-target values. Local replay of the captured Data responses yielded USD 49,584,000,000 original, 37,813,000,000 recast and 44,589,000,000 current.
- The probe used two MCP searches and three attempted reads overall: FY2024 exact, FY2025 comma selector rejected with HTTP 400, and a separate diagnostic with the supported FY2025 contiguous range. No model or REST calls. The demo has no retries and only the verified selectors: at most two searches and two reads (202 Data credits by the documented 100/1 price schedule; not metered usage), no Microsoft REST fallback because neither verified selection needed it, and at most three model requests. Task 3 still needs a fresh, complete model-driven live run and approved recording.
