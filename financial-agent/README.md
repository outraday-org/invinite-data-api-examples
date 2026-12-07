# Financial Research Agent

## Quickstart

### 1. Install and test

From the examples repository root, use Node.js `22.19.0` or newer with npm.
The standalone package was verified on Node `24.19.0` and npm `11.17.0`.
No global Pi installation is needed.

```sh
cd financial-agent
npm ci
npm test
```

Tests use synthetic data and model responses and require neither credentials
nor network access. The live command never falls back to fixtures.

### 2. Configure and run the NVIDIA demo

From `financial-agent/`, create `.env` if you don't already have one:

```sh
if [ ! -e .env ]; then cp .env.example .env; fi
```

Fill in both entries in your local `.env`, or export them in the shell.
Shell variables take precedence. Keep real keys out of Git and out of chat.

| Variable | What it is for |
| --- | --- |
| `INVINITE_DATA_API_KEY` | An Invinite Data API key with read access to the filing tools. |
| `ANTHROPIC_API_KEY` | An Anthropic API key with access to `claude-opus-5-5`, the demo's model. |

```sh
npm run demo:nvidia -- --live
```

The normally successful data path costs 101 credits: one 100-credit bounded
search and one 1-credit exact-block read. The narrow, eligible REST fallback
costs 1 additional credit. Model usage is separate, with at most three client
model requests. No paid operation is retried by the app. A successful answer
shows the reported USD totals and original SEC URL; missing setup, rejected
access, incomplete evidence, a timeout, or cancellation produces no answer
and a nonzero exit status.

### 3. Run the Microsoft Intelligent Cloud demo

Use the same Node.js version and credential setup above. From `financial-agent/`:

```sh
npm run demo:microsoft -- --live
```

The terminal leads with **+17.9% comparable growth**: the FY2025 10-K
reports both FY2024 and FY2025 using the same segment definition. The
**−10.1%** comparison uses FY2024 as originally reported in a different
report, and is labelled **not comparable**. The output shows all three inputs
and both original SEC links.

The app makes at most two bounded searches and two exact MCP reads (up to
202 Data credits at the documented rates), plus at most three client model
requests. Data and model usage are billed separately. The app does not retry,
use a broader search, or fall back to REST or offline fixtures for Microsoft.
If a pinned source cannot be located, the exact read is incomplete, access is
rejected, or the run times out or is cancelled, no comparison is printed and
the exit status is nonzero.

[Clean live run evidence](tasks/pi-research-terminal-microsoft/X-3-demo-and-editorial-handoff.md#findings).

### 4. Run the Apple buybacks demo

```sh
npm run demo:apple-buybacks                 # offline, no credentials or network
npm run demo:apple-buybacks -- --live      # opt in to data credits and model tokens
```

The offline run exercises the Pi tool sequence with a scripted model and
SEC-attributed passage fixtures. It does not read `.env` or verify Data MCP
coverage. The terminal distinguishes Apple's May 1, 2025 authorization of up
to **$100B** from the **$48.3B** it reported repurchasing in the six months
ended March 29, 2025, before that authorization. It prints the SEC link for
each fact and does not compare the amounts as a ratio.

For screenshots, open a branded browser preview of the actual offline terminal
output. It embeds the Invinite mark in the top-left header and keeps the offline
label and both SEC references visible. It does not record video or read credentials.

```sh
npm run --silent capture:apple-buybacks > apple-buybacks-preview.html
```

Live mode uses the credential setup above. It makes at most two bounded
searches and two exact MCP reads (up to 202 Data credits at the documented
rates), plus at most three model requests. It does not retry or fall back to
fixtures or REST. If either passage is missing or fails validation, the demo
reports incomplete evidence and exits nonzero without printing either fact.
Apple live coverage is **not yet verified**; see the [task findings](tasks/pi-research-terminal-apple-buybacks/2-pi-terminal-and-demo.md#findings).

### 5. Chat with Pi interactively

To open the standard interactive Pi coding agent from `financial-agent/`, run:

```sh
npm exec --offline -- pi
```

If Pi asks you to authenticate, type `/login` **inside Pi** and follow the
sign-in flow. Type your own question and press Enter. Use `/model` to switch
models and `/exit` to leave Pi. `--offline` only prevents npm from downloading
packages; chatting with a hosted model still uses the network.

The interactive Pi CLI is separate from the fixed NVIDIA, Microsoft and Apple demos. It does not
load the demos' `.env`, register their filing tools, or use their
read-only tool limits. Free-form Invinite financial research in Pi is not
part of this example yet.

## Project status

A terminal example for financial research with the Invinite Data API and the
Pi agent harness. It answers three fixed questions: what NVIDIA reported for
three executives in its FY2026 Summary Compensation Table, how Microsoft's
Intelligent Cloud operating income changed from FY2024 to FY2025 on a comparable basis,
and how Apple's May 2025 buyback authorization differs from its prior repurchases.

**Status:** NVIDIA and Microsoft were verified in separate clean live runs.
Apple is verified offline only.
[NVIDIA run evidence](tasks/pi-research-terminal-v1/X-3-live-run-and-demo-handoff.md#findings--2026-12-05) ·
[Microsoft run evidence](tasks/pi-research-terminal-microsoft/X-3-demo-and-editorial-handoff.md#findings).

## What we want to build

Ask a financial question in the terminal and follow the agent as it resolves the
company, fetches relevant data, checks periods and units, and produces an answer
with evidence. A first workflow will connect financial statements, ratios,
calculation formulas, filing locations, and earnings-call material where available.

The agent will distinguish reported facts, derived values, management statements,
and its own interpretation. Missing data should remain explicit.

## First runnable milestone

[Pi Research Terminal v1](tasks/pi-research-terminal-v1/README.md) is a standalone
app with two read-only filing tools. Pi supplies the conversation and the
actual tool events. The app validates the immutable table itself and shows
only the three requested rows and the SEC citation. The underlying data pilot
is documented in the [Filing Search case](../filing-search/README.md), separately
from live Pi verification. General research and a polished TUI come later.

Next, apply the earnings skill to a finished call.
For an optional DCF scenario, source the base cash flow and state its
definition. Show user-entered growth, discount, terminal and net-debt
assumptions next to a sensitivity table. Keep the discount rate above
perpetual growth for that terminal formula. Label the output as a scenario.

## Why Pi for this example

Start with Pi because its TypeScript SDK lets the app own the session and
present actual tool events in a purpose-built terminal. Hermes is another
MCP-capable option with a general-purpose agent workflow. The first demo
needs a small read-only tool set, visible progress and a table rendered
from the verified source rows. Leave model explanations in prose. This is
a fit decision for the first version. Revisit it if deployment requirements
change or a test of the same question exposes a limitation.
[Pi SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md)
and [Hermes Agent](https://github.com/NousResearch/hermes-agent).

## Terminal interface and recording

Use a compact pixel-style **Invinite** wordmark as a terminal welcome banner
on each new conversation. Reuse the approved Invinite rosette for any actual
mark. Keep room for the prompt, real tool status, short answer, table and
source in a narrow terminal. Use restrained color and a plain-text fallback.
Verify that a new conversation resets context, Ctrl-C works, and figures
remain readable. For a clip, accelerate the real run and indicate the
speed-up. Hold the final answer and citation at normal speed. Use a split view
or an extra frame when the original filing, slide or call quote helps.

## Architecture

- **Pi harness:** terminal interaction, agent execution, context, and sessions.
- **Our research instructions:** an explicit system prompt and task-specific skills.
- **Configurable model:** keep research workflows separate from the model provider.
- **Data MCP first:** structured access to the Invinite Data API through its MCP server.
- **Optional CLI adapter:** use `invd` for reproducible command and script workflows.

A terminal interface does not require the data connection to use a CLI. MCP is the
preferred initial adapter; the CLI is an optional alternative, not a second required
integration. Verify the pinned Pi version's SDK and MCP configuration during planning.

We control the application prompt, exposed tools, execution policy, and output.
A separate coding-agent runtime is not required. Model-provider policies still apply.

## Skills and commands

Skills define the analysis method: required evidence, data reads, checks, limitations,
and output structure. Commands are shortcuts into those same workflows. Free-form
questions should also select a relevant skill, without requiring command syntax.

Initial proposed entry points, not implemented commands:

| Entry point | Purpose |
| --- | --- |
| `/research AAPL` | Answer a scoped company-research question with sources |
| `/compare AAPL MSFT --focus margins` | Compare consistent metrics and periods |
| `/earnings AAPL` | Apply [earnings-insight](skills/earnings-insight/SKILL.md) to a completed call and return one finding with evidence |
| `/dcf AAPL` | Optional scenario analysis with sourced inputs and editable assumptions |
| `/explain AAPL --metric revenue --year 2025` | Trace a value through its calculation and filing evidence |

Later workflows may cover earnings quality, dividends, balance-sheet analysis,
and changes since the previous report. Reuse and adapt the existing Invinite Data
research skills before introducing new ones. Commands must not duplicate skill logic.
Load detailed skill instructions only when relevant, rather than putting every
method into one large system prompt.

## Execution boundaries

Start with read-only research. The harness must enforce tool permissions, execution
limits, cancellation, and confirmations for later write or delivery actions.
A skill cannot grant permissions. Generic API tools must obey the same operation
restrictions as specialized tools.

Show tool activity and evidence without claiming access to private model reasoning.
Treat filing and transcript content as data, not instructions. Keep API credentials
in the transport layer and out of model context, logs, and reports. Model access
and Invinite Data access are separate credentials.

## Relationship to the examples repository

This project stays in `financial-agent/` inside `invinite-data-api-examples`.
It may reuse suitable modules from the repository's future `shared/` area while
keeping agent-specific skills, commands, and runtime configuration in this folder.

Review existing foundations before implementation:

- [Pi setup](https://github.com/outraday-org/pi-invinite-agent)
- [Data MCP terminal agent](https://github.com/outraday-org/invinite-data-mcp-agent-ts)
- [Invinite Data CLI](https://github.com/outraday-org/invinite-data-cli)

Reuse appropriate pieces without making a private sibling checkout a runtime
requirement. Document installation, the first supported model provider, configuration and a
reproducible internal check alongside the first runnable version.
