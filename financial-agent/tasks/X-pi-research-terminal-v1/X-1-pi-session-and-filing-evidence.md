# 1 · Pi session and filing evidence

> Historical record: the demo command below was retired. See [`npm run agent`](../../README.md#run-it) for the current entry point.

> **Status: DONE — offline acceptance verified**

## Goal

Run one guided prompt through the real Pi SDK with explicit, bounded read-only tools. Retrieve an immutable NVIDIA compensation-table block suitable for validation in Task 2.

## Prerequisites

None. Read the [project plan](../../README.md), [tasklist decisions](README.md) and [existing NVIDIA pilot](../../../filing-search/README.md#first-demo). For the optional live smoke, authorized Data MCP access and a configured model provider are required; do not make test execution depend on them.

## Current Behavior

The pilot is documented and the project's earnings skill is reference material. There is no package or executable here. The documented pilot used Data API operations, not this Pi tool pair.

## Desired Behavior

The same bounded data adapter can run over fixtures in tests or over authorized Data MCP in an explicitly requested live run. The verified source payload is kept locally in this process, separate from model prose and logs.

## Requirements

1. Set up a standalone Node/TypeScript package in `financial-agent/` with an npm lockfile, a `test` script, and `npm run demo:nvidia -- --live` as the paid opt-in. Without the flag or required configuration, exit with setup guidance before opening a network connection; never substitute fixtures for live results. Verify the selected Pi and MCP client releases and declare their common Node baseline (the inspected Pi `0.78.1` requires Node `>=22.19.0`). Use Pi's `createAgentSession`, `customTools`, an explicit `tools` list naming only the wrappers, and `session.subscribe`. Use in-memory configuration and an explicit resource loader with no user/project discovery; do not inherit extensions, credentials, or model selection from a Pi installation. Support one explicitly configured model/provider for the first run. A fixed prompt is enough; no REPL or sibling imports.
2. Discover the served tools at `https://api.data.invinite.com/mcp` over Streamable HTTP with `INVINITE_DATA_API_KEY` as the bearer credential. Check the deployed schemas against the local v2 contract before making a paid call; never register the discovered catalog with Pi. App code fixes the search to `symbol=NVDA`, `form=DEF 14A`, `q=summary compensation table`, `mode=lexical`, inclusive `filed_from=2026-05-11` and `filed_to=2026-05-13`, and one bounded page with no cursor. Validate `structuredContent.data` and coverage metadata. Accept only the pilot's accession `0001045810-26-000036` and primary document/version. The pilot hit can cite heading `b00690`; request table block `b00692` only for immutable version `548f7ec1-0bd6-5301-b060-6e3732829764`. Require a matching hit and usable citation; no broad search, pagination, or guessed block after a version mismatch. Report empty complete search separately from a missing hit on a partial, unknown, or paginated result.
3. Call `read_filing` with `version_id` and `blocks` only (no filing lookup or section request). The inspected v2 implementation runs `getDocumentVersion` once and puts its full body under `structuredContent.data`; the text preview may be flattened or clipped. Validate the structured body before deciding on fallback. Only if the deployed tool succeeds for the requested selection but its representation demonstrably omits table structure, try the same `GET /v1/document-versions/{version_id}?blocks=b00692` on `https://api.data.invinite.com`. Do not repeat the read just because the preview is clipped or the upstream selection/structure is itself incomplete. Malformed responses, wrong identity, MCP `isError`, HTTP/transport errors, and cancellation never authorize fallback. No redirects carrying credentials or model-picked URLs. Preserve returned headers/cells and verified source identity locally; pass only the minimal tool result to the model.
4. Cap application attempts at one search call, one exact-block MCP call and one eligible REST request. The inspected normal data path costs 101 credits (100 + 1), or 102 with the REST read, excluding model usage. A qualifying unknown-symbol 404 can trigger a server-side 1-credit suggestion lookup instead of progressing to the document read. Check deployed pricing before the approved smoke. Reserve each call before awaiting it, require a valid search before accepting the read, and disable automatic paid retries. Apply an overall deadline as well as request timeouts; propagate abort and close/dispose the transport and session. Classify HTTP status and MCP tool-level failures into safe local messages (generic refusal when the upstream cause is ambiguous). Distinguish invalid credentials, denied access, billing/rate limits, timeout or transport failure, malformed/partial evidence and wrong identity; none produces a verified answer. Never print raw credentials, headers, or provider errors. No backend provisioning.
5. Co-locate tests using a real Pi session to assert its effective active tool list, plus fake transport/session tests for the pinned requests and handoff. Cover malformed envelopes, complete no-match versus partial no-match, heading-only hits versus heading-only evidence, wrong accession/version, structured success with clipped preview, eligible REST fallback, no fallback on error or incomplete upstream data, cancellation/timeouts, and concurrent/repeated or out-of-order tool calls. Keep fixtures minimal, checked in, and labeled offline; do not check in private responses or configuration. Record optional authorized live observations separately from fixture results.

## Files to Create / Modify

| Path | Action | Purpose |
| --- | --- | --- |
| `financial-agent/package.json`, `financial-agent/package-lock.json`, TypeScript config if needed | Create | Standalone scripts, dependencies and runtime baseline |
| `financial-agent/src/pi-session.ts`, `financial-agent/src/filing-evidence.ts`, `financial-agent/src/demo.ts` | Create | Minimal SDK session, bounded I/O and demo entry |
| Co-located tests and minimal labeled test fixtures | Create | Offline verification of data/tool boundaries |
| `financial-agent/.env.example` | Update if needed | Existing Data placeholder plus model configuration names; root `.gitignore` already excludes `.env` and `node_modules/` |

## Acceptance Criteria

- `npm ci` and `npm test` run from `financial-agent/` without root or sibling project configuration; the tests make no network calls. Missing live setup or opt-in makes zero provider/data calls.
- The real Pi session exposes exactly the two wrappers. Fake transport tests assert one search and one exact-block read at most, even under repeat or concurrent calls.
- A heading-only result cannot become verified compensation. The structured payload wins over a clipped preview; the REST fallback is bounded and fails closed on refused, malformed, or incomplete upstream data.
- Live tool parity is reported with actual method and output evidence, or explicitly marked blocked with the missing prerequisite. No claims of a runnable live demo before Task 3.

## Findings — 2026-12-05

- Pinned Pi SDK `1.8.0`, MCP SDK `1.32.2`, and their common Node baseline `>=22.19.0`. The in-memory Pi session uses Anthropic `claude-opus-5-5` with adaptive thinking and Anthropic's server-side fallback option. It allows at most three client model requests, with no client retry. The CLI reads only the two named keys from shell variables or `financial-agent/.env`.
- In a scratch copy of the package (no credentials, parent project or sibling checkout), Node `v24.19.0` and npm `11.17.0`: `npm ci --offline --no-audit --no-fund` installed 209 packages. npm warned about a deprecated transitive dependency and an unapproved `protobufjs` lifecycle script; no script approval was added. `npm run typecheck` passed; `npm test` passed all 13 network-free tests, including a real Pi prompt and real MCP client using synthetic responses.
- `npm run demo:nvidia` without `--live`, and `npm run demo:nvidia -- --live` without both keys in the clean copy, each exited 1 with setup guidance before loading the network clients. `git diff --check` passed.
- The two tool schemas are pinned from the local Data API v2 snapshot. The fixture read exercises structured data with a clipped preview, and a separate synthetic HTML-only representation exercises the guarded REST fallback. Neither proves the deployed shape or current pricing.
- The Task 1 verification did not make live calls. [Task 3 subsequently confirmed](X-3-live-run-and-demo-handoff.md#findings--2026-12-05) the deployed catalog and prices, plus retrieval of the exact NVIDIA block in MCP `structuredContent.data`.
