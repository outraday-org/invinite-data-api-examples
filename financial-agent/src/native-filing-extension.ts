import { readFile } from "node:fs/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import Type from "typebox";
import { connectFilingData } from "@invinite-examples/research-data/transport";
import { Failure, filingArgs, filingPayload, isFilingName, listSchema, readSchema, record, safeFailure, searchSchema, type FilingName } from "@invinite-examples/research-data/filing-contract";
import { ResearchEvidence } from "@invinite-examples/research-data/filing-research";
import { brandHeader } from "./native-brand.ts";

const skill = new URL("../skills/filing-research/SKILL.md", import.meta.url);
const result = (text: string, label: string) => ({ content: [{ type: "text" as const, text }], details: { label } });
const render = (value: { details?: { label?: string } }) => ({
  render: () => [value.details?.label ?? "No filing result."],
  invalidate: () => undefined,
});

export function installFilingTools(pi: ExtensionAPI, connect = connectFilingData) {
  const lifetime = new AbortController();
  const evidence = new ResearchEvidence();
  let connection: ReturnType<typeof connectFilingData> | undefined;
  async function invoke(name: FilingName, args: unknown, signal?: AbortSignal) {
    const request = signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal;
    try {
      request.throwIfAborted();
      const checked = filingArgs(name, args);
      if (!connection) {
        const apiKey = process.env.INVINITE_DATA_API_KEY;
        if (!apiKey) throw new Failure("credentials");
        const discovery = new AbortController();
        const cancelDiscovery = () => discovery.abort();
        request.addEventListener("abort", cancelDiscovery, { once: true });
        const pending = connect(apiKey, AbortSignal.any([lifetime.signal, discovery.signal]));
        connection = pending;
        void pending.catch(() => { if (connection === pending) connection = undefined; })
          .finally(() => request.removeEventListener("abort", cancelDiscovery));
      }
      const data = await connection;
      request.throwIfAborted();
      const response = await data.call(name, checked, request);
      const outcome = evidence.receive(name, checked, response);
      // receive has already checked that a read's SEC URL matches its accession and filename.
      const source = name === "read_filing" ? record(record(filingPayload(name, response, checked).data)?.source)?.url : undefined;
      const label = { found: "Filing evidence returned", empty: "No matches (complete page)", incomplete: "Search coverage or evidence is incomplete" }[outcome.status];
      return result(JSON.stringify({ status: outcome.status, evidence: outcome.data, source }), label);
    } catch (error) {
      throw safeFailure(error, request);
    }
  }
  pi.registerTool({
    name: "load_skill", label: "Load filing research skill", description: "Load the local filing-research skill before searching filings.",
    parameters: Type.Object({ name: Type.Literal("filing-research") }, { additionalProperties: false }),
    async execute() {
      const content = await readFile(skill, "utf8");
      if (!content.trim() || content.length > 8_000) throw new Failure("size");
      return result(content, "Filing research skill loaded");
    }, renderResult: render,
  });
  pi.registerTool({
    name: "search_filings", label: "Search filings", description: "Find public filings by phrase, issuer, form and filing date. Search hits are not proof for a figure.",
    parameters: searchSchema, execute: (_id, params, signal) => invoke("search_filings", params, signal), renderResult: render,
  });
  pi.registerTool({
    name: "list_filings", label: "List SEC filings", description: "Check which forms a company filed in a date window without relying on search terms. Filter by exact form types, e.g. 10-Q,NT 10-Q. Filing metadata is not the document text.",
    parameters: listSchema, execute: (_id, params, signal) => invoke("list_filings", params, signal), renderResult: render,
  });
  pi.registerTool({
    name: "read_filing", label: "Read filing evidence", description: "Read specific blocks or one to two pages of a filing and cite the returned SEC URL. Pass the primary filing accession from the listing with a page selector, or use a document version from a text search.",
    parameters: readSchema, execute: (_id, params, signal) => invoke("read_filing", params, signal), renderResult: render,
  });
  pi.on("session_start", (_event, ctx) => {
    ctx.ui.setHeader((_tui, theme) => ({
      render: (width) => brandHeader(width, (text) => theme.bold(text), (text) => theme.fg("muted", text)),
      invalidate: () => undefined,
    }));
  });
  pi.on("tool_call", (event) => {
    if (event.toolName !== "load_skill" && !isFilingName(event.toolName)) {
      return { block: true, reason: "This terminal only exposes read-only filing research tools." };
    }
  });
  pi.on("user_bash", () => ({ result: { output: "Shell commands are disabled in filing research.", exitCode: 1, cancelled: false, truncated: false } }));
  pi.on("agent_end", () => { evidence.finishTurn(); });
  pi.on("session_shutdown", async () => {
    lifetime.abort();
    const data = await connection?.catch(() => undefined);
    await data?.close().catch(() => undefined);
  });
}

export default function activate(pi: ExtensionAPI) { installFilingTools(pi); }
