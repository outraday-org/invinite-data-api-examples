# Financial Research Agent

A planned terminal agent for financial research with the Invinite Data API,
built on the Pi agent harness.

**Status: concept only.** This folder contains a README, not a runnable agent.
No installation, commands, skills, or model integrations have been implemented here.

## What we want to build

Ask a financial question in the terminal and follow the agent as it resolves the
company, fetches relevant data, checks periods and units, and produces an answer
with evidence. A first workflow will connect financial statements, ratios,
calculation formulas, filing locations, and earnings-call material where available.

The agent will distinguish reported facts, derived values, management statements,
and its own interpretation. Missing data should remain explicit.

## First runnable milestone

Build a standalone terminal app in this folder on the
[Pi SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md).
The first question is “How did Microsoft Intelligent Cloud operating income
change in FY25 on a comparable basis?” The terminal shows company and period
resolution, the source read, then a short answer and a table. The user can ask
a follow-up in the same session.

The table contains the fiscal period, operating income, reporting basis and
source. Keep the originally reported FY24 figure distinct from the FY24 figure
recast in the FY25 report. Render the table from validated result rows in the
app, with compact columns and source links below it. The model explains the
comparison in prose. Show actual tool activity and make missing evidence visible.
See the [FY24 filing](https://www.sec.gov/Archives/edgar/data/789019/000095017024087843/msft-20240630.htm)
and [FY25 filing](https://www.sec.gov/Archives/edgar/data/789019/000095017025100235/msft-20250630.htm).

Pin a Pi SDK version and verify that it supports an explicit tool allowlist and
session events. Start with one configurable model and read-only Data MCP tools
for company resolution, segment metrics and filing evidence. Register only the
needed tools, with no inherited filesystem, shell or write tools. Keep market
streaming in the Filing Radar. A transcript-backed follow-up can come after the
first comparison works.

The first release is ready when an internal run returns the comparable FY24 and
FY25 figures, computes the change, keeps both sources visible, and handles a
missing figure without filling it in. Verify table rendering in a narrow terminal
and Ctrl-C cancellation. Record the question, progress, table and one source
link for the X clip.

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
| `/earnings AAPL` | Analyze results, guidance, and call discussion |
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
