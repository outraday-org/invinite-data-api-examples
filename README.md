# Invinite Data examples

These projects use our financial data API to read company statements, build charts,
watch new filings and answer research questions in a terminal.

The repository contains plans. Runnable code and setup instructions will be added
to each project as its first workflow is verified.

| Project | First workflow |
| --- | --- |
| [Financial Research Agent](financial-agent/README.md) | Ask free-form filing questions and follow-ups in a Pi terminal using read-only Data MCP; get answers with links to retrieved evidence. |
| [Company Screen](company-screen/README.md) | Build a local screener with `load_bulk("metrics", ...)` + incremental updates (`own_screener.py`), manual `update_of` merges (`update_by_hand.py`), server-side screening (`screen_on_server.py`), and grouped/mixed-period `POST /v1/screen` + Matrix checks against an offline local stub by default. |
| [Financial Statements](financial-statements/PLAN.md) | Open a statement in the browser or look up one value, period and filing source in the terminal. |
| [Financial Charts](financial-charts/PLAN.md) | Compare revenue and margin in the browser or scan both series in the terminal. |
| [Alert Manager and Filing Radar](alert-manager/PLAN.md) | Manage alert rules and webhook deliveries in the browser. Watch new filings in the terminal, then add news and account alert events to the same connection. |
| [Earnings Calendar and Call Player](earnings/README.md) | Find earnings, play recordings with a synced transcript and follow live calls once the pipeline is enabled. |
| [Filing Search](filing-search/README.md) | Search SEC filings, open cited passages and tables, and verify an answer in the browser or terminal. |
| [Insider Holdings and Trades](insider-holdings/README.md) | Follow an insider transaction from the filing to a separate view of the latest reported position. |
| [Raw XBRL Facts and Notes](raw_xbrl.py) | Fetch a treasury company's Bitcoin holdings over time (`us-gaap:CryptoAssetFairValue`, MSTR) and diff its debt footnote using `XBRLApi` (`--offline` stub supported). |
| [Reverse DCF Calculator](research-data/reverse-dcf/README.md) | Solve for market-implied 5-year revenue CAGR offline with a discount-rate × terminal-growth sensitivity table and a standalone `portfolio-agent` valuation rule. |

Each project lives in its own folder and will document how to run it from this
repository. Keep API keys in the local environment and out of output, recordings
and source control. Include an `.env.example` with placeholders where needed.

## Project tasklists

Each project owns its plans in `<project>/tasks/`. The [Financial Research Agent task index](financial-agent/tasks/README.md) lists the interactive agent and the historical fixed demos. From the repository root, use `/write-tasks <project>/tasks/<feature> <goal>`, `/validate-tasklist <path>` or `/execute-tasklist <path>`. The shared workflow skills are in [`.claude/skills/`](.claude/skills/).

## Git workflows

- [`/commit-and-push`](.claude/commands/commit-and-push.md) commits the requested
  changes and pushes the feature branch without staging unrelated work.
- [`/create-pr-and-merge`](.claude/skills/create-pr-and-merge/SKILL.md) validates
  the feature branch, opens or reuses its GitHub PR, and merges only after
  checks and approval. It does not run paid demos or publish recordings.

## Before sharing

Use an ignored local environment file or a configured credential store. Commit
only placeholder values in `.env.example`. Keep credentials out of auth
screens, shell exports, tool traces and recorded URLs. Review the staged diff
and run a redacted secret scan such as `gitleaks git --staged --redact` before
committing. Review final frames, subtitles and exported media separately.
