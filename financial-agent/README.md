# Financial Research Agent

> **MCP server 4.0.0 (live since 2026-12-31) changes the three filing tools this agent uses**: `list_filings` and
> `search_filings` take `company`, `from` and `to` instead of `symbol`, `filed_from` and `filed_to`, `read_filing` reads by
> `section` and `cursor` (no `blocks`, `pages` or `version_id`), and the answer format changes. This agent does not run
> against the live server until it is adapted to the 4.x answers (it refuses a server whose tools differ).

Ask a free-form question about a public company’s SEC filing in a Pi conversation. The agent can search filings and read relevant passages or tables through Invinite Data MCP. It reports actual tool outcomes and links back to a retrieved source when there is usable evidence.

## Run it

Use Node.js `24.19.0`, pnpm `10.24.0` for the neutral shared package, and npm for this existing example. No global Pi installation is needed. Clone the repository, install both packages' pinned dependencies, and run the offline tests:

```sh
git clone https://github.com/outraday-org/invinite-data-api-examples.git
cd invinite-data-api-examples/research-data
pnpm install --frozen-lockfile --ignore-scripts
cd ../financial-agent
npm ci
npm test
```

If you already cloned the repository, install `research-data` first and then enter `financial-agent`. The shared examples-owned package supplies the MCP wire implementation and full filing/citation validators. This example imports its exports directly, and still exposes **only** filing list/search/read; portfolio-only financial tools and shell execution remain unavailable. No old internal-module aliases remain. The local directory dependency is development wiring, not an immutable production release pin.

Tests use synthetic model and Data responses; no credentials or network are needed for the tests. To use the real services, create a local `.env` if you don't already have one:

```sh
if [ ! -e .env ]; then cp .env.example .env; fi
```

Set `INVINITE_DATA_API_KEY` and **one model provider key** in `.env`, or export them in the shell. Select the model with `AGENT_MODEL=provider/model`; if omitted, it defaults to `anthropic/claude-opus-5-5`. Shell variables take precedence, including an explicitly empty value. Keep keys out of Git, logs and recordings.

| Variable | Required access |
| --- | --- |
| `INVINITE_DATA_API_KEY` | Always required: `list_filings`, `search_filings` and `read_filing` on `https://api.data.invinite.com/mcp` |
| `ANTHROPIC_API_KEY` | Required only for `anthropic/...`; API access to the selected Claude model |
| `OPENAI_API_KEY` | Required only for `openai/...`; API access to the selected GPT model |
| `GEMINI_API_KEY` | Required only for `google/...`; Google Gemini API access to the selected model |

### Model selection

The terminal supports **Anthropic, OpenAI and Google Gemini** through Pi's native adapters. These model IDs are included in the pinned Pi `1.8.0` catalog:

| Provider | Example `AGENT_MODEL` values | Key |
| --- | --- | --- |
| Anthropic | `anthropic/claude-opus-5-5` (default), `anthropic/claude-sonnet-5-5`, `anthropic/claude-haiku-5-5` | `ANTHROPIC_API_KEY` |
| OpenAI | `openai/gpt-5.4`, `openai/gpt-5-mini` | `OPENAI_API_KEY` |
| Google Gemini | `google/gemini-2.5-pro`, `google/gemini-2.5-flash` | `GEMINI_API_KEY` |

For example, to use OpenAI, set these values in `.env` (with your own keys):

```dotenv
INVINITE_DATA_API_KEY=your-data-key
AGENT_MODEL=openai/gpt-5.4
OPENAI_API_KEY=your-openai-key
```

For Gemini, set `AGENT_MODEL=google/gemini-2.5-flash` and `GEMINI_API_KEY` instead. For Claude, use an `anthropic/...` model and `ANTHROPIC_API_KEY`. You do not need keys for the other providers.

Other text models from these providers are accepted if present in the bundled Pi catalog; Google selections must be Gemini models. Unknown model IDs and unsupported providers are rejected before Pi starts. Catalog inclusion does not guarantee that your provider account can access a model or that a preview remains available. Startup validates against the bundled catalog without fetching updates. Custom endpoints, OpenAI-compatible third-party providers, cloud-provider variants and subscription/OAuth logins are not configured by this example. Offline tests verify selection and isolation, not live model availability or answer quality.

`AGENT_MODEL` sets the startup model and the initial model-cycling scope. Only the selected provider key is passed to the isolated Pi process. Pi's native `/model` picker remains available (and may refresh its catalog); other models need access through that provider key. To change providers or persist a different startup model, update `.env` and restart.

### Start the terminal

```sh
npm run agent
```

`npm run agent` opens the native Pi terminal UI. Type a question and press Enter; Pi shows tool activity and streams the answer as Markdown. Try: “What net cash from operations did Meta report for the first nine months of 2026 in its Q3 10-Q? Cite the cash-flow statement.” Each launch starts a fresh conversation, and follow-ups keep context within it. Use Esc to interrupt and `/quit` to exit.

**Submitting a question uses live services** and may consume Invinite Data credits and tokens from the selected model provider (Anthropic, OpenAI or Google), billed separately. There is no fixed credit price per question: check the server's published base cost for filing search and document-version reads, and your Invinite Data usage for actual debits. This example does not calculate the charge or retry a refused tool call. There is no fixture or REST fallback.

## Scope and limits

- The Data tools are the reviewed filing list, search and read. Use the filing list to check whether a specific form was filed and the search tool to locate text. Reads can use the accession from a listing or a version ID from search; page reads are limited to two contiguous pages. There is no fixed request count per question. Pi automatic retries are disabled. Discovery and Data calls are limited to 20 seconds; list and search pages are capped at ten hits, and reads and responses are size-bounded.
- The [filing research skill](skills/filing-research/SKILL.md) helps resolve the issuer and period, locate evidence, and distinguish reported facts from calculations and interpretation. The existing [earnings skill](skills/earnings-insight/SKILL.md) is reference content only; this CLI cannot fetch earnings-call transcripts or audio.
- A successful empty page, incomplete coverage, and a failed tool call are different outcomes. A search snippet locates a filing, but does not support a figure. The read tool validates the filing identity and SEC link before giving the model filing evidence. Pi streams its own interpretation; the terminal does not certify every claim or calculation, so check the cited passage before relying on it.
- Pi runs in an isolated temporary directory without saved chat history or global Pi settings, plugins, and connectors. Model-facing coding tools and the native `!` shell shortcut are disabled. The filing tool cards summarize their results instead of showing the raw payloads.

## History

The fixed NVIDIA, Microsoft and Apple demo commands have been retired. Their [task records](tasks/README.md) preserve previous verification, including the distinction between offline fixtures and prior live runs. The [Pi Financial Agent tasklist](tasks/X-pi-financial-agent/README.md) tracks the new entry point.

The branded Apple buybacks HTML preview depended on the retired offline demo. Its capture script is preserved in Git history at `909e5c9`; it is not an active command. The [Invinite mark](assets/invinite-mark.svg) remains available as an asset.
