# Financial Research Agent

Ask a free-form question about a public company’s SEC filing in a Pi conversation. The agent can search filings and read relevant passages or tables through Invinite Data MCP. It reports actual tool outcomes and links back to a retrieved source when there is usable evidence.

## Run it

From the repository root, use Node.js `22.19.0` or newer and npm. No global Pi installation is needed.

```sh
cd financial-agent
npm ci
npm test
```

Tests use synthetic model and Data responses; no credentials or network are needed for the tests. To use the real services, create a local `.env` if you don't already have one:

```sh
if [ ! -e .env ]; then cp .env.example .env; fi
```

Fill in both values in `.env`, or export them in the shell. Shell variables take precedence. Keep keys out of Git, logs and recordings.

| Variable | Required access |
| --- | --- |
| `INVINITE_DATA_API_KEY` | `list_filings`, `search_filings` and `read_filing` on `https://api.data.invinite.com/mcp` |
| `ANTHROPIC_API_KEY` | `claude-opus-5-5` through Pi's Anthropic adapter |

```sh
npm run agent
```

`npm run agent` opens the native Pi terminal UI. Type a question and press Enter; Pi shows tool activity and streams the answer as Markdown. Try: “What net cash from operations did Meta report for the first nine months of 2026 in its Q3 10-Q? Cite the cash-flow statement.” Each launch starts a fresh conversation, and follow-ups keep context within it. Use Esc to interrupt and `/quit` to exit.

**Submitting a question uses live services** and may consume Invinite Data credits and Anthropic tokens, billed separately. There is no fixed credit price per question: check the server's published base cost for filing search and document-version reads, and your Invinite Data usage for actual debits. This example does not calculate the charge or retry a refused tool call. There is no fixture or REST fallback.

## Scope and limits

- The Data tools are the reviewed filing list, search and read. Use the filing list to check whether a specific form was filed and the search tool to locate text. Reads can use the accession from a listing or a version ID from search; page reads are limited to two contiguous pages. There is no fixed request count per question. Pi automatic retries are disabled. Discovery and Data calls are limited to 20 seconds; list and search pages are capped at ten hits, and reads and responses are size-bounded.
- The [filing research skill](skills/filing-research/SKILL.md) helps resolve the issuer and period, locate evidence, and distinguish reported facts from calculations and interpretation. The existing [earnings skill](skills/earnings-insight/SKILL.md) is reference content only; this CLI cannot fetch earnings-call transcripts or audio.
- A successful empty page, incomplete coverage, and a failed tool call are different outcomes. A search snippet locates a filing, but does not support a figure. The read tool validates the filing identity and SEC link before giving the model filing evidence. Pi streams its own interpretation; the terminal does not certify every claim or calculation, so check the cited passage before relying on it.
- Pi runs in an isolated temporary directory without saved chat history or global Pi settings, plugins, and connectors. Model-facing coding tools and the native `!` shell shortcut are disabled. The filing tool cards summarize their results instead of showing the raw payloads.

## History

The fixed NVIDIA, Microsoft and Apple demo commands have been retired. Their [task records](tasks/README.md) preserve previous verification, including the distinction between offline fixtures and prior live runs. The [Pi Financial Agent tasklist](tasks/pi-financial-agent/README.md) tracks the new entry point.

The branded Apple buybacks HTML preview depended on the retired offline demo. Its capture script is preserved in Git history at `909e5c9`; it is not an active command. The [Invinite mark](assets/invinite-mark.svg) remains available as an asset.
