# Invinite Data examples

These projects use our financial data API to read company statements, build charts,
watch new filings and answer research questions in a terminal.

The repository contains plans. Runnable code and setup instructions will be added
to each project as its first workflow is verified.

| Project | First workflow |
| --- | --- |
| [Financial Statements](financial-statements/PLAN.md) | Open a statement in the browser or look up one value, period and filing source in the terminal. |
| [Financial Charts](financial-charts/PLAN.md) | Compare revenue and margin in the browser or scan both series in the terminal. |
| [Alert Manager and Filing Radar](alert-manager/PLAN.md) | Manage alert rules and webhook deliveries in the browser. Watch new filings in the terminal, then add news and account alert events to the same connection. |
| [Financial Research Agent](financial-agent/README.md) | Ask a question in a Pi-based terminal and get a source-linked table using read-only Data MCP tools. |

Each project lives in its own folder and will document how to run it from this
repository. Keep API keys in the local environment and out of output, recordings
and source control. Include an `.env.example` with placeholders where needed.
