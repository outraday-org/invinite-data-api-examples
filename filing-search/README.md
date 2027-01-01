# Filing Search

Find what a company disclosed, open the relevant passage or table, and check
the answer against the original SEC filing.

**Status:** Planned example. The underlying Data API operations have been
verified for the NVIDIA proxy pilot. The browser and terminal applications
described below still need to be built.

## First demo

Ask “What did NVIDIA report as FY2026 total compensation for Jensen Huang,
Colette Kress and Ajay Puri?” Show the search, then open the full Summary
Compensation Table from the cited 2026 proxy, then present the requested rows.

| Executive | FY2026 total reported compensation |
| --- | ---: |
| Jensen Huang | $36,343,830 |
| Colette Kress | $14,340,850 |
| Ajay Puri | $14,777,327 |

These amounts are the Total column of the Summary Compensation Table. Keep
salary, stock awards, the fiscal year and the separate SEC “compensation
actually paid” disclosure distinct. Show all rows in the source viewer and
label the three rows above as the selection for this question. [NVIDIA 2026
DEF 14A](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000036/nvda-20260512.htm).

The December 2, 2026 internal pilot processed six specified NVIDIA filings on
their first attempt and published the six primary documents. The validated
lexical search returned 2025 and 2026 sources. The full FY2026 table was read
from the 2026 document. One older archive snapshot remained incomplete, so the
pilot establishes the example and its source without establishing complete
multi-year archive coverage.

## How to build it

1. **Find a passage.** Build a browser search form and a small terminal
   command against [filing search](https://data.invinite.com/docs/get--_v1_search_filings).
   Provide company, filing form, item and date filters. Start with lexical
   search and offer exact text as a separate literal mode. Submit on demand
   and fetch additional results only when requested. A search page costs
   100 credits under the documented contract. Show coverage and capped results
   from the response without treating partial or unindexed data as no match.
2. **Open the evidence.** Render each hit with highlighted text, form, date,
   filing and file name and its source URL. Follow the cited document
   (accession and file name) and block into the
   [document read](https://data.invinite.com/docs/get--_v1_filings_%7Baccession%7D_documents_%7Bname%7D).
   Use neighboring blocks or the document outline to locate a complete table
   when a hit lands on its heading. Fetch the cited block explicitly once
   identified. Preserve column headers, units, row labels and footnotes
   alongside the original link. A snippet alone cannot support a table answer.
3. **Answer a specific question.** Start with a deterministic NVIDIA table
   selection. Display only rows backed by the returned table and retain the
   entire table in the evidence view. Later, expose search and read as
   read-only tools in the existing [Pi research example](../financial-agent/README.md).
   Use a real tool trace for recorded demos. If the correct table or context
   cannot be verified, show the source and what could not be established.

For a reproducible NVIDIA check, search with `symbol=NVDA`, `form=DEF 14A`,
`q=summary compensation table` and `mode=lexical`. Select the result for
accession `0001045810-26-000036` and use the version and block references from
the response. In the verified pilot, block `b00690` was the heading and
`b00692` was the table in version `548f7ec1-0bd6-5301-b060-6e3732829764`.
Keep those IDs with the demo case. General searches resolve IDs from the API.

## Why this search scope

The backend uses an explicit form policy so a search can report what it actually
covers. The documented research policy groups forms by the job they help with:

| Research question | Form families in the documented policy |
| --- | --- |
| What did the company report or disclose? | `10-K*`, `10-Q*`, `8-K*`, `20-F*`, `40-F*`, `6-K*` |
| What is the issuer registering or telling investors about a deal? | `S-1*`, `F-1*`, `S-4*`, `F-4*`, `424B4`, `425` |
| Where are executive compensation and voting disclosures? | `DEF 14A` and `DEFA14A` |

A trailing `*` in the backend policy adds exactly the original form and its
`/A` amendment. It is not a prefix wildcard or UI query syntax. Send explicit
form names when filtering. `DEF 14A` is the definitive proxy. `DEFA14A`
is additional definitive proxy material and can also appear as part of an
8-K. Start with `DEF 14A` for NVIDIA's full pay table.
[SEC EDGAR Filer Manual](https://www.sec.gov/files/edgar/filermanual/edgarfilermmanual-vol2-c3.pdf#page=55).

Use the response's `meta.index.forms_indexed` for the index's reported policy and
`meta.index` for coverage of the specific query. The policy list describes
eligibility. Acquisition, document publication and search indexing each need to
succeed before a passage is searchable. The historical warming job can have a
narrower set of forms and dates. Show a distinct state for a form outside the
policy, partial coverage and a complete search without a match. An old proxy
can have a searchable primary document while its archive snapshot remains
incomplete.

## What belongs to a result

- **Amendments:** Show an original and its `/A` filing as separate submissions
  with their own accession and filing date. Pair them only when the link is
  supported by the filing evidence. Read the explanatory note before describing
  what changed. A subsequent restated figure and a formal amendment are
  different kinds of evidence.
- **Exhibits:** Open [filing detail with `expand=documents`](https://data.invinite.com/docs/get--_v1_filings_%7Baccession%7D)
  for the available main document and attachments. An earnings release can be
  in Exhibit 99.1. Use the returned file, version and source to open it. An
  attachment listed in the filing does not establish that its text was indexed.
- **Citations:** Keep accession, filename, immutable document version and the
  block reference from the hit. Open that version when following the citation so
  a newer document extraction does not change the passage the user opened.
  For a table, retain the header, row, units and footnote references.

## More questions to try

| Question | Where to look and what to verify |
| --- | --- |
| How concentrated was NVIDIA's FY2026 revenue? | Find “Direct Customers” in the 10-K. Report the two disclosed shares, 22% and 14%, without guessing customer names. [SEC filing table and note](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000021/R25.htm) |
| Why are there two FY24 operating income numbers for Microsoft's Intelligent Cloud? | Compare the FY24 and FY25 10-K segment passages and use the version with the consistent segment definition. [FY24 10-K](https://www.sec.gov/Archives/edgar/data/789019/000095017024087843/msft-20240630.htm) and [FY25 10-K](https://www.sec.gov/Archives/edgar/data/789019/000095017025100235/msft-20250630.htm) |
| What did ADTRAN reclassify after its Q2 2023 earnings release? | Open the 8-K/A and check the explanatory note and affected liabilities. [ADTRAN 8-K/A](https://www.sec.gov/Archives/edgar/data/926282/000119312523212439/d515577d8ka.htm) |
| Are the per-share figures in Apple's 2020 report already split-adjusted? | Locate the split note before applying a second adjustment. [Apple FY2020 10-K](https://www.sec.gov/Archives/edgar/data/320193/000032019320000096/aapl-20200926.htm) |

## Ready to show

- [ ] Run the NVIDIA query with internal access and verify all requested
  values, labels and fiscal period against the SEC original.
- [ ] Show the full table and original link in the web example.
- [ ] Record one terminal run from question to source and selected rows.
- [ ] Check an exact phrase, a complete no-match result, a partial-coverage
  result and a form outside the index policy. Verify that changing filters
  resets pagination.
- [ ] Open a cited attachment and compare an original filing with its verified
  amendment. Keep both versions and source links visible.
- [ ] Document setup, cost per search page and a reproducible query. Add the
  project link to the release post after the code is public.
