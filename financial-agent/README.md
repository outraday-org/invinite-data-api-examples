# Financial Research Agent

A planned terminal agent for financial research with the Invinite Data API,
built on the Pi agent harness.

**Status:** First project in the series. The plan and the
[earnings skill](skills/earnings-insight/SKILL.md) are in this repository.
The runnable Pi harness, model wiring and terminal UI are planned.

## What we want to build

Ask a financial question in the terminal and follow the agent as it resolves the
company, fetches relevant data, checks periods and units, and produces an answer
with evidence. A first workflow will connect financial statements, ratios,
calculation formulas, filing locations, and earnings-call material where available.

The agent will distinguish reported facts, derived values, management statements,
and its own interpretation. Missing data should remain explicit.

## First runnable milestone

Implementation is planned in [Pi Research Terminal v1](tasks/pi-research-terminal-v1/README.md). Stop after one verified, recordable NVIDIA run; general research and a polished TUI come later.

Build a standalone terminal app on the
[Pi SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md).
Pin a version with explicit tool registration and session events. MCP supplies
financial data. Pi supplies the conversation and tool activity. The app supplies
research skills, validated table rendering and a terminal layout for recording.
Start with a configurable model and a minimal read-only tool allowlist.

First question: “What did NVIDIA report as FY2026 total compensation for Jensen
Huang, Colette Kress and Ajay Puri?” The API pilot establishes the search and
source read. Use the existing filing search and document tools and confirm
that the complete table is available through the tool surface. Where direct
block selection is needed, use the authorized read-only document operation.
Render the three FY2026 rows with the reported total and link to the proxy.
A runnable web example is unnecessary for this demo.
See the [Filing Search case](../filing-search/README.md).

Next, apply the earnings skill to a finished call, and later demonstrate the
comparable Microsoft Intelligent Cloud FY25 calculation. See the [FY24 filing](https://www.sec.gov/Archives/edgar/data/789019/000095017024087843/msft-20240630.htm)
and [FY25 filing](https://www.sec.gov/Archives/edgar/data/789019/000095017025100235/msft-20250630.htm).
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
