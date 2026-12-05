# 1 · Pi session and filing evidence

> **Status: TODO**

## Goal

Run one guided prompt through the real Pi SDK with explicit, bounded read-only tools. Retrieve an immutable NVIDIA compensation-table block suitable for validation in Task 2.

## Prerequisites

None. Read the [project plan](../../README.md), [tasklist decisions](README.md) and [existing NVIDIA pilot](../../../filing-search/README.md#first-demo). For the optional live smoke, authorized Data MCP access and a configured model provider are required; do not make test execution depend on them.

## Current Behavior

The pilot is documented and the project's earnings skill is reference material. There is no package or executable here. The documented pilot used Data API operations, not this Pi tool pair.

## Desired Behavior

The same bounded data adapter can run over fixtures in tests or over authorized Data MCP in an explicitly requested live run. The verified source payload is kept locally in this process, separate from model prose and logs.

## Requirements

1. Set up a standalone Node/TypeScript package in `financial-agent/`, with lockfile and `demo:nvidia` / `test` scripts. Pin the Pi SDK and MCP client only after verifying their supported Node engines and API. Use the actual SDK session factory and event stream. No global Pi install, sibling repository imports, or optional project/user extension loaders. Verify the default tool registry has no shell/file/write capability rather than relying on prompt text. A fixed prompt is enough; don't build a REPL here.
2. Discover the served MCP tools from the documented Invinite Data endpoint and expose only task-specific wrappers for `search_filings` and exact-block `read_filing`. Fix the search to `NVDA`, `DEF 14A`, `summary compensation table`, lexical mode, and a narrow date window around May 12, 2026. Verify filter and quota semantics against the served schema. The pilot expects accession `0001045810-26-000036`; accept only a matching hit and require immutable version and block information. Use the pilot's known table block only if the immutable version matches; a heading alone is not proof. Refuse missing evidence rather than trying broad searches.
3. Try the immutable version/block via `read_filing` first. The snapshot advertises passage reads, not a guarantee of preserved table shape. If an authorized read lacks complete table structure, explicitly use the same constrained version/block through the documented read-only `GET /v1/document-versions/{version_id}` operation. Do not fall back on auth, entitlement, rate-limit or transport failure; do not forward a token to a new host or permit model-picked URLs. Preserve returned table headers/cells and trusted source identity. The Pi adapter receives evidence, not secrets or unexplained fallback values.
4. Cap the demo at one paid search, one MCP document read, and one optional REST block request. Use a request deadline, support abort, close the transport/session, and do not silently retry. Remember attempted operations in process so reissued tool calls cannot exceed the cap. A bad key, denied scope, timeout, empty/partial data, and wrong accession must produce distinguishable outcomes and no claimed answer. Do not print raw credentials, request headers, or unsanitized provider errors. Use a gitignored local configuration file or an explicit process environment; only a placeholder example may be tracked. No backend provisioning or changes.
5. Co-locate mock-session and fake-transport tests. Cover the exact requests, only-allowed tool registry, normal search-to-document flow, heading-only, wrong accession/version, structured REST fallback, no fallback on refusal, cancellation/timeouts, and repeated search within the same session. Use a labeled checked-in fixture with only the required fields, not private response bodies/configs. Record live method and source observations separately; do not present a mocked run as evidence about the real service.

## Files to Create / Modify

| Path | Action | Purpose |
| --- | --- | --- |
| `financial-agent/package.json` and corresponding lockfile | Create | Standalone scripts, dependencies and runtime baseline |
| `financial-agent/src/pi-session.ts`, `src/filing-evidence.ts`, `src/demo.ts` | Create | Minimal SDK session, bounded IO and demo entry |
| Co-located tests and minimal labeled test fixtures | Create | Offline verification of data/tool boundaries |
| `financial-agent/.env.example`, project ignore rule if needed, `financial-agent/README.md` | Create / update | Portable setup without real keys |

## Acceptance Criteria

- Root and sibling product configurations are not needed to install or test the package.
- The fake transport asserts the fixed search/read and the absence of default tool capabilities in the registered Pi session.
- A heading-only result cannot become verified compensation. The exact-block fallback is bounded and fails closed on a denied or unauthenticated response.
- Live tool parity is reported with actual method and output evidence, or explicitly marked blocked with the missing prerequisite. No claims of a runnable live demo before Task 3.
