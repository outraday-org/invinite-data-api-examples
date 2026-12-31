// Pins the three filing tools of Data MCP 4.x (text answers) and the offline answers the tests use, from the published
// files of one Data API commit, without a request:
//   node scripts/generate-text-filing-contract.ts --api <data-api checkout> --commit <sha> [--check]
import { pinnedTools, sourcesFromCli, writeOrCheck } from "./contract-source.ts";

const { sources, check } = sourcesFromCli({ tools: "data-mcp-tools.snapshot.json", fixtures: "mcp-consumer-fixtures.json" });
const file = (path: string) => new URL(`../${path}`, import.meta.url);
const reads = ["search_filings", "list_filings", "read_filing"];
writeOrCheck(file("src/text-filings/tool-contract.json"), pinnedTools(sources.tools, reads), check);

type Case = { request: { name: string }; result?: { isError?: boolean } };
const { about, protocols, cases } = sources.fixtures as { about: string; protocols: string[]; cases: Case[] };
// Every answer of a tool the examples call, and every refusal: the error envelope is the same for all tools.
writeOrCheck(file("test/mcp-consumer-fixtures.json"), { about, protocols,
  cases: cases.filter(({ request, result }) => result && (reads.includes(request.name) || result.isError)) }, check);
