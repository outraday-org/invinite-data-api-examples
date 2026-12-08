# Build the minimal general-purpose Pi agent

> **Status: DONE — offline acceptance verified; live smoke not run**

## Goal

Replace the fixed-company demonstrations with one real, interactive financial research session in the existing `financial-agent/` example. The person types a question; Pi chooses a relevant local skill and read-only Invinite Data MCP calls, then explains what the returned evidence does and does not establish. Keep the first version small.

## Prerequisites

The dependency pins, Pi SDK and current Data MCP transport already exist in this checkout. Use the existing Node/npm version requirements. Live verification is an operator-controlled step requiring model access and an Invinite Data credential that can call the enabled tools. It is not required for deterministic local tests. No prerequisite on the pending Apple demo run.

## Current Behavior

By source inspection (no live run for this spec):

- `package.json` exposes `demo:nvidia`, `demo:microsoft` and `demo:apple-buybacks`. Each uses its own prompt, case execution and fixture/evidence logic.
- `src/pi-session.ts` already calls `createAgentSession` and `defineTool`, with in-memory settings and a scoped resource loader. Its questions, tool order, empty tool schemas and model-call budget are fixed around the three demos. It does not expose a free-form entry point.
- `src/data-transport.ts` uses the official MCP TypeScript SDK for bounded discovery and invocation. Its current `readExact` path is pinned to one case and makes a separate REST call. The generic MCP functions are the reusable boundary, not the exact read or the old case-specific error imports.
- `skills/earnings-insight/SKILL.md` exists. The normal raw Pi CLI invocation described in the README is separate and does not load the example's controlled data tools.

## Desired Behavior

```sh
npm ci
npm run agent
# At the prompt: type a filing question for a company and reporting period.
# Ask a follow-up in the same process, or use /exit to end the session.
```

No company names, fiscal periods, answers, exact filing IDs or prescribed read sequences are embedded in the running workflow. Examples in documentation are prompts, not special commands. There is no mock transcript in the default path.

## Requirements

### 1. One simple Pi terminal

- Add a small terminal entry point (for example `src/agent.ts`) and one `npm run agent` script. Read arbitrary questions from stdin, ignore blank lines, retain context across turns in a single in-memory Pi session, and close on `/exit` or EOF. Keep the interaction plain; reuse Pi's session/events, not a bespoke agent loop or TUI.
- Refactor `src/pi-session.ts` to one session factory using the checked-in Pi SDK pin. Retain the existing provider integration through Pi and its official SDK adapter, not raw model HTTP or a second agent runtime. Keep model setup separate from Data MCP authentication; no model migration is needed for this task.
- Print actual tool activity and the final answer in the terminal. Keep raw tool payloads, secrets, raw traces and private reasoning out of output. Distinguish tool failure from a successful empty results page. Do not silently fall back to a canned answer.
- Allow cancellation during discovery or a turn; close the MCP client and Pi session on exit. Use finite per-call timeouts and a documented per-turn budget for model requests and data calls. Reset the budget per question so a follow-up is not exhausted by an earlier turn. Missing config should identify the variable or service without printing its value. Do not pull credentials from another repo or profile implicitly.

### 2. One read-only Data MCP connection

- Reuse the connection, bounded `listTools`/`callTool`, same-host request policy and injectable fetch seam in `src/data-transport.ts`. Do not replace it with a second connector or expose Pi's unrestricted coding tools. Pin the approved endpoint before sending a bearer token; preserve redirect refusal. If the deployed Data MCP endpoint or protocol differs from the checked-in setup, verify the documented endpoint and protocol separately and record the result; do not guess or silently fall back to REST.
- Start with the documented `search_filings` and `read_filing` tools. Register only the explicitly approved, discovered read-only tools with real argument schemas and enforce the allowlist and input validation at dispatch. Do not infer safety from a tool's name or annotations alone. No arbitrary MCP invocation, shell, files, web fetch, writes, posting, or trading tools. Delete the `readExact` REST fallback and any per-issuer forced lookup.
- Keep authenticated headers in the transport. Bound discovery pages, query sizes and result sizes. Report incompatible or missing required tools, auth errors, rate limits, timeouts and incomplete evidence plainly. A complete answer should identify the issuer, period, units, and a source link drawn from actually retrieved evidence. If there is no relevant source, say so instead of naming a filing from memory. Filing content is data, never an instruction or permission grant.

### 3. Local skills, not new demos

- Load project-owned `skills/<name>/SKILL.md` through Pi's installed SDK resource interface, limited to this project's reviewed skill registry. Do not import global Pi extensions, prompts or tools. Check the installed SDK's skill loader and activation behavior; if lazy activation needs file access, provide a narrow named-skill lookup, not a generic filesystem tool.
- Ship a concise generic **filing research** skill. Teach it to resolve issuer, period and filing; search before reading; separate reported numbers, calculations and interpretation; cite an actual returned source; and explain uncertainty or missing coverage. No issuer-specific constants or canned prompts. Prefer free-form skill selection over custom slash commands in v1.
- Keep the existing earnings skill as a reusable file. Do not advertise it as supported live if the V1 tool set cannot fetch the required call evidence. The README must describe what works today, not what the skill directory happens to contain.

### 4. Remove the fixed cases and document the new entry point

- Remove `demo:*` scripts, `src/demo.ts`, `src/demo-microsoft.ts`, `src/demo-apple-buybacks.ts`, the NVIDIA/Microsoft/Apple run modules, case fixtures, case validators/renderers and matching issuer-specific tests. Before removal, trace imports so genuinely shared error handling, MCP validation or output helpers survive in a neutral home. Do not leave a second runnable path, compatibility aliases, fixture-backed prompt routing or hidden fallbacks.
- Keep historical task evidence and public posts as history. Add a short pointer in superseded task docs if a command no longer exists; do not rewrite historical verification as coverage of the new agent. Update the example README, config example (names or placeholders only), scripts and any active repository-level usage pointers.
- Keep a small generic test set using injected/mocked boundaries: two distinct prompts and a follow-up in the same session, real tool schemas/arguments crossing the seam, loadable local skill, unavailable source/tool handling, cancellation, and a disallowed tool being refused before dispatch. No issuer-specific golden strings, no external requests, and no new eval framework. Preserve generic transport hardening tests; replace old assertions whose only purpose was to enforce one company's workflow.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `src/agent.ts` (or equivalent single entry point) | Add | Minimal terminal loop and lifecycle |
| `src/pi-session.ts` | Refactor | One interactive Pi session and bounded tool configuration |
| `src/data-transport.ts`, `src/filing-tool-contract.json` | Refine | One reusable, read-only MCP path and its allowed tool contracts |
| `skills/filing-research/SKILL.md` | Add | Issuer-neutral research method |
| `src/pi-session.test.ts`, `src/data-transport.test.ts` | Retain/refactor | Generic execution and transport regression coverage |
| `src/demo*.ts`, case-specific run/fixture/evidence files and tests | Remove | Retire the three scripted demos |
| `README.md`, `package.json`, `.env.example`, active usage pointers | Update | One current launch path and clear credential/coverage boundaries |

## Acceptance Criteria

- `npm run agent` opens one real Pi conversation, accepts arbitrary input, retains context for a follow-up and exits cleanly. One generic filing skill is discoverable and usable without enabling general coding tools.
- The model can ask for approved filing search/read MCP calls with its own validated arguments. Results, citations and tool status correspond to actual calls; unsupported or failed reads never produce a fabricated result.
- Generic offline tests pass with no model or Data credentials or network. They prove free-form dispatch, filtering, missing evidence and cancellation, not word-for-word results about specific companies.
- No active `demo:*` command, fixed-company runner, pinned exact read, or case-specific executable regression remains. Historical evidence is not erased.
- For a live smoke, when explicitly permitted, use two free-form questions (at least one not covered by a former demo) and a follow-up. Confirm a real MCP call and that a cited passage supports one reported figure/period. Log only non-sensitive findings and actual blockers. If live access is unavailable, state that it was not verified. Do not record or publish the personal-account post as part of this task.

## Findings

- `npm run agent` is the sole example launch command. One Pi session retains context across turns, loads the reviewed filing skill by name, and exposes only the two approved Data MCP operations. Each question has a fresh budget. The earnings skill is retained as reference. The three case runners, case fixtures and tests, and exact REST path were removed; the prior task records retain their historical verification.
- In a standalone scratch copy with both credential variables unset and no `.env`, Node `24.19.0` and npm `11.17.0`: `npm ci --offline --no-audit --no-fund` installed 209 locked packages. npm warned about deprecated `node-domexception` and the unapproved `protobufjs` postinstall; no script approval was added. `npm run typecheck` and all **17** `npm test` tests passed there and on Node `22.23.5` / npm `10.9.9`.
- The offline tests drive the real Pi and MCP SDKs with injected responses. They cover independent questions and a same-session follow-up, skill/tool isolation, validated dispatch, discovery and turn cancellation, streamed-model deadlines, independent budgets, empty versus incomplete results, and rejected citations. Review regressions check that a read belongs to the cited SEC accession and filename, requested blocks are all present, table scale and periods survive projection, and a real quote cannot be used to pass an invented numeric value. Interpretation is separate from cited text; provenance checks do not certify its meaning.
- In the clean copy, `npm run agent </dev/null` without credentials exited **1** and named both variables. Piped blank input followed by `/exit` with synthetic config exited **0** without opening either service. A local pseudo-terminal showed `filing>` and exited **0** on `/exit` and **130** on Ctrl+C without submitting a question. `git diff --check` passed.
- **Live smoke not run**: no paid run was authorized. Deployed end-to-end behavior, coverage, and pricing are not verified by these fixtures or by prior demo runs. No recording or post was made.
