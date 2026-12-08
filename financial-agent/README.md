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
| `INVINITE_DATA_API_KEY` | `search_filings` and `read_filing` on `https://api.data.invinite.com/mcp` |
| `ANTHROPIC_API_KEY` | `claude-opus-5-5` through Pi's Anthropic adapter |

```sh
npm run agent
```

Try: “What net sales did Costco report for fiscal 2025, and in what units?” Then ask: “What period did that filing use?” These are example prompts, not shortcuts. Each process starts a fresh conversation; follow-ups in that process retain context. Use `/exit` or EOF to close it. Ctrl+C cancels discovery or the active question and exits. Blank lines are ignored.

**Submitting a question uses live services** and may consume Invinite Data credits and Anthropic tokens, billed separately. There is no fixture or REST fallback. The general agent is verified offline; a live end-to-end smoke has not been run. The old demo results do not verify this entry point.

## Scope and limits

- The only Data tools are the reviewed filing search and filing read. Each question allows up to six application model requests and six filing calls, with no paid retries by the app. Discovery and Data calls are limited to 20 seconds, model calls to 30 seconds, and a question to two minutes. Search pages are capped at ten hits; reads and responses are size-bounded.
- The [filing research skill](skills/filing-research/SKILL.md) helps resolve the issuer and period, locate evidence, and distinguish reported facts from calculations and interpretation. The existing [earnings skill](skills/earnings-insight/SKILL.md) is reference content only; this CLI cannot fetch earnings-call transcripts or audio.
- A successful empty page, incomplete coverage, and a failed tool call are different outcomes. A search snippet locates a filing, but does not support a figure. The terminal checks the filing identity, source excerpts and reported numeric values, then renders the original SEC link and a short quote. It labels Pi’s interpretation separately. The checks do not prove that the interpretation is correct or validate derived amounts; check the original passage before relying on the answer.
- The Pi session is in memory. It does not import global Pi settings, extensions or tools, or expose shell, arbitrary file access, web fetch, writes or trading. Filing text is evidence, not instructions. Raw tool payloads and private model reasoning are not printed.

## History

The fixed NVIDIA, Microsoft and Apple demo commands have been retired. Their [task records](tasks/README.md) preserve previous verification, including the distinction between offline fixtures and prior live runs. The [Pi Financial Agent tasklist](tasks/pi-financial-agent/README.md) tracks the new entry point.

The branded Apple buybacks HTML preview depended on the retired offline demo. Its capture script is preserved in Git history at `909e5c9`; it is not an active command. The [Invinite mark](assets/invinite-mark.svg) remains available as an asset.
