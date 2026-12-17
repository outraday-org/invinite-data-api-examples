# Shared research data

Examples-owned transport/validation package used directly by **financial-agent** and **portfolio-agent**. Neither example imports the other's internal modules. There are no old-path re-exports or contract-file aliases.

- `/transport`: one pinned-origin Streamable HTTP MCP wire implementation. `connectFilingData` composes the filing-only validation policy; `connectMcp` requires an explicit consumer policy. Discovery is bounded to four pages and checks input/output contracts. No ambient server, arbitrary URL, coding tool or shell is exposed.
- `/filing-contract`, `/filing-research`, `/filing-tool-contract`: the existing full filing validation, including exact accession/version, SEC archive/filename, selected block IDs, table units/periods, truncation/continuation and citation checks. Financial-agent's allowed tools are unchanged.
- `/budget`: per-job request/byte/deadline reservations, fixed-endpoint fetch wrapper, streaming byte limits, independent abort/deadline enforcement and safe named refusals. Unknown billed usage is `null`. Quota/rate refusals stop; there is no automatic retry or paid fallback.

Use Node24.19.0 and pnpm10.24.0. `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm test` run this package. Tests use fake transports only. The package has its own pnpm lock. Financial-agent retains its existing npm package/lock ownership and its npm `file:../research-data` source symlink. Portfolio-agent uses pnpm's `link:../research-data` so Node resolves native TypeScript outside node_modules (Node refuses type-stripping within an installed node_modules copy). Portfolio-agent has one pnpm lock, not competing npm/pnpm locks.

The directory dependency is **not an immutable production delivery**. A release must deliver and verify this package and its exact dependency closure as well as the consuming example. No registry publication or operational activation is implied by local tests.
