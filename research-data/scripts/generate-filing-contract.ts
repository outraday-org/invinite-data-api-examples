/**
 * Pins the three filing reads and the offline answers the tests use. Reads two published Data API files, no network:
 *   node scripts/generate-filing-contract.ts --api <data-api checkout> --commit <sha> [--check]
 */
import { pinnedTools, sourcesFromCli, writeOrCheck } from "./contract-source.ts";

const { sources, check } = sourcesFromCli({ tools: "data-mcp-tools.snapshot.json", fixtures: "mcp-consumer-fixtures.json" });
const file = (path: string) => new URL(`../${path}`, import.meta.url);
// The order is part of the pin: consumers read the first entry as `read_filing`.
writeOrCheck(file("src/filings/filing-tool-contract.json"), pinnedTools(sources.tools, ["read_filing", "search_filings", "list_filings"]), check);

type Case = { id: string; about: string; request: { name: string }; result?: { isError?: boolean } };
const reads = ["read_filing", "search_filings", "list_filings", "get_financials"];
const { about, protocols, cases } = sources.fixtures as { about: string; protocols: string[]; cases: Case[] };
// Every answer of a tool the examples call, and every refusal: the error envelope is the same for all tools.
writeOrCheck(file("test/mcp-consumer-fixtures.json"), { about, protocols,
  cases: cases.filter(({ request, result }) => result && (reads.includes(request.name) || result.isError)) }, check);
