# Shared research data

> **Two filing readings live here.** `text-filing-*` is Data MCP 4.x (text answers, `cursor`, `section`), used by the
> **financial-agent**. `filing-*` reads the structured 3.x answers for the **portfolio-agent**, which waits for server
> 4.1.0 (`get_financials`) and does not run against the live server until then. A program that needs exact fields reads
> the REST API.

Examples-owned transport/validation package used directly by **financial-agent** and **portfolio-agent**. Neither example imports the other's internal modules. There are no old-path re-exports or contract-file aliases.

- `/transport`: one pinned-origin Streamable HTTP MCP wire implementation. The address is `https://api.data.invinite.com/mcp` with the header `x-invinite-readonly: true`: these clients only read, and the server enforces that too. It needs Data MCP server 3.x. `connectFilingData` composes the filing-only validation policy; `connectMcp` requires an explicit consumer policy. Discovery is bounded to four pages and checks input/output contracts. No ambient server, arbitrary URL, coding tool or shell is exposed.
- `/filing-contract`, `/filing-research`, `/filing-tool-contract`: the existing full filing validation, including exact accession/version, SEC archive/filename, selected block IDs, table units/periods, truncation/continuation and citation checks. `toolEnvelope` is the one reading of a tool result: `ok: true` with `state` `complete` or `partial`, or `ok: false` with a coded error (also from text alone). Decisions follow `code` and `action`, never a sentence. `Failure.message` adds a fix in our own words from the pinned argument names; the provider's sentences are dropped. Financial-agent's allowed tools are unchanged.
- `/text-filing-contract`, `/text-filing-research`, `/text-filing-tool-contract`: the 4.x filing tools (`list_filings`,
  `search_filings`, `read_filing`; arguments `company` / `from` / `to` / `cursor`, a read by `accession` + `section`).
  The same Streamable HTTP wire (`/transport`, `connectMcp`) with its own policy: the arguments are pinned, a success is
  text, a refusal is the typed `{ok: false, error}`. Evidence is a passage page: verbatim excerpt, accession, section,
  block and the SEC index page of that filing; lists, search hits and outlines are never proof. Regenerate the pin with
  `node scripts/generate-text-filing-contract.ts --api <data-api checkout> --commit <sha> [--check]`.
- `/budget`: per-job request/byte/deadline reservations, fixed-endpoint fetch wrapper, streaming byte limits, independent abort/deadline enforcement and safe named refusals. Unknown billed usage is `null`. Quota/rate refusals stop; there is no automatic retry or paid fallback.

## Pinned contract and test answers

`src/filings/filing-tool-contract.json` (the three reads, without descriptions) and `test/mcp-consumer-fixtures.json` (real answers of the server) are generated, never edited. Any other schema on the server stops the connection before the first call. One command regenerates these and the portfolio agent's pins from the contract files of one Data API commit, without a request; a second run writes the same bytes, and `--check` only compares:

```sh
../scripts/generate-contracts.sh --api <data-api checkout> --commit <sha> [--check]
```

## Install and test

Use Node24.19.0 and pnpm10.24.0. `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm test` run this package, including `src/filings`. Tests use fake transports only. The package has its own pnpm lock. Financial-agent retains its existing npm package/lock ownership and its npm `file:../research-data` source symlink. Portfolio-agent uses pnpm's `link:../research-data` so Node resolves native TypeScript outside node_modules (Node refuses type-stripping within an installed node_modules copy). Portfolio-agent has one pnpm lock, not competing npm/pnpm locks.

The directory dependency is **not an immutable production delivery**. A release must deliver and verify this package and its exact dependency closure as well as the consuming example. No registry publication or operational activation is implied by local tests.
