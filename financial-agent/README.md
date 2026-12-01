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
requirement. A later implementation plan will define installation, supported
providers, configuration, skill packaging, and verification.
