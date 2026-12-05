import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import contract from "./filing-tool-contract.json" with { type: "json" };
import { Failure, READ, httpFailure, safeFailure, type FilingTransport } from "./filing-evidence.ts";

const origin = "https://api.data.invinite.com";
const mcpUrl = `${origin}/mcp`;
const exactUrl = `${origin}/v1/document-versions/${READ.version_id}?blocks=${READ.blocks}`;
const timeout = 20_000;

function schemaShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(schemaShape);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== "description")
      .map(([key, child]) => [key, schemaShape(child)]));
  }
  return value;
}

export function verifyCatalog(catalog: readonly { name: string; inputSchema?: unknown; outputSchema?: unknown; annotations?: unknown }[]) {
  for (const expected of contract) {
    const tools = catalog.filter(tool => tool.name === expected.name);
    if (tools.length !== 1) throw new Failure("schema");
    const { name, inputSchema, outputSchema, annotations } = tools[0];
    if (!isDeepStrictEqual(schemaShape({ name, inputSchema, outputSchema, annotations }), expected)) {
      throw new Failure("schema");
    }
  }
}

function classify(error: unknown, signal: AbortSignal): Failure {
  if (signal.aborted) return safeFailure(error, signal);
  if (error instanceof StreamableHTTPError && error.code) return httpFailure(error.code);
  if (error instanceof McpError) {
    if (error.code === ErrorCode.RequestTimeout) return new Failure("timeout");
    if (error.code === ErrorCode.InvalidRequest || error.code === ErrorCode.InvalidParams) return new Failure("malformed");
    return new Failure("refused");
  }
  return safeFailure(error);
}

export async function connectData(apiKey: string, runSignal: AbortSignal, fetcher = globalThis.fetch): Promise<FilingTransport & { close(): Promise<void> }> {
  const headers = { Authorization: `Bearer ${apiKey}` };
  const client = new Client({ name: "pi-research-terminal", version: "0.1.0" });
  const requestContext = new AsyncLocalStorage<AbortSignal>();
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers },
    fetch: (input, init) => {
      const requestSignal = init?.method === "POST" ? requestContext.getStore() : undefined;
      if (new URL(input instanceof Request ? input.url : input).href !== mcpUrl) throw new Failure("transport");
      return fetcher(input, {
        ...init, redirect: "error",
        signal: AbortSignal.any([runSignal, ...(init?.signal ? [init.signal] : []), ...(requestSignal ? [requestSignal] : [])]),
      });
    },
    reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 },
  });
  const discoverySignal = AbortSignal.any([runSignal, AbortSignal.timeout(timeout)]);
  try {
    await requestContext.run(discoverySignal, () => client.connect(transport, { signal: discoverySignal, timeout }));
    let cursor: string | undefined;
    const tools: Awaited<ReturnType<typeof client.listTools>>["tools"] = [];
    for (let page = 0; page < 4; page++) {
      const params = cursor ? { cursor } : {};
      const response = await requestContext.run(discoverySignal, () => client.listTools(params, { signal: discoverySignal, timeout }));
      tools.push(...response.tools);
      cursor = response.nextCursor;
      if (!cursor) break;
    }
    if (cursor) throw new Failure("schema");
    verifyCatalog(tools);
  } catch (error) {
    await client.close().catch(() => undefined);
    throw classify(error, discoverySignal);
  }
  return {
    close: () => client.close(),
    async call(name, args, signal) {
      try {
        return await requestContext.run(signal, () => client.callTool({ name, arguments: args }, undefined, { signal, timeout }));
      } catch (error) { throw classify(error, signal); }
    },
    async readExact(signal) {
      const response = await fetcher(exactUrl, { headers, signal, redirect: "error" });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw httpFailure(response.status);
      }
      try { return await response.json(); }
      catch (error) { throw signal.aborted ? safeFailure(error, signal) : new Failure("malformed"); }
    },
  };
}
