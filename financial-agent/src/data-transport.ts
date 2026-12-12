import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import contract from "./filing-tool-contract.json" with { type: "json" };
import { Failure, filingArgs, filingPayload, httpFailure, safeFailure, type FilingTransport } from "./filing-contract.ts";

const origin = "https://api.data.invinite.com";
const mcpUrl = `${origin}/mcp`;
const timeout = 20_000;
const maxBytes = 512 * 1024;

function boundedResponse(response: Response, fail: () => void): Response {
  if (!response.body) return response;
  if (Number(response.headers.get("content-length")) > maxBytes) {
    void response.body.cancel().catch(() => undefined);
    fail();
    throw new Failure("size");
  }
  let bytes = 0;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) {
        fail();
        throw new Failure("size");
      }
      controller.enqueue(chunk);
    },
  }));
  return new Response(body, response);
}

function schemaShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(schemaShape);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== "description")
      .map(([key, child]) => [key, schemaShape(child)]));
  }
  return value;
}

export function verifyCatalog(catalog: readonly { name: string; inputSchema?: unknown; outputSchema?: unknown; annotations?: unknown; execution?: { taskSupport?: string } }[]) {
  for (const expected of contract) {
    const tools = catalog.filter(tool => tool.name === expected.name);
    if (tools.length !== 1 || tools[0].execution?.taskSupport === "required") throw new Failure("schema");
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
  const requestContext = new AsyncLocalStorage<{ signal: AbortSignal; oversized: AbortController }>();
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers },
    async fetch(input, init) {
      const request = init?.method === "POST" ? requestContext.getStore() : undefined;
      if (new URL(input instanceof Request ? input.url : input).href !== mcpUrl) throw new Failure("transport");
      const response = await fetcher(input, {
        ...init, redirect: "error",
        signal: AbortSignal.any([runSignal, ...(init?.signal ? [init.signal] : []), ...(request ? [request.signal] : [])]),
      });
      if (response.status >= 300 && response.status < 400) {
        void response.body?.cancel().catch(() => undefined);
        throw new Failure("transport");
      }
      return boundedResponse(response, () => request?.oversized.abort());
    },
    reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 },
  });
  const discoverySize = new AbortController();
  const discoverySignal = AbortSignal.any([runSignal, AbortSignal.timeout(timeout), discoverySize.signal]);
  const discovery = { signal: discoverySignal, oversized: discoverySize };
  try {
    await requestContext.run(discovery, () => client.connect(transport, { signal: discoverySignal, timeout }));
    let cursor: string | undefined;
    const cursors = new Set<string>();
    const tools: Awaited<ReturnType<typeof client.listTools>>["tools"] = [];
    for (let page = 0; page < 4; page++) {
      const response = await requestContext.run(discovery, () => client.listTools(cursor ? { cursor } : {}, { signal: discoverySignal, timeout }));
      tools.push(...response.tools);
      cursor = response.nextCursor;
      if (!cursor) break;
      if (cursor.length > 1024 || cursors.has(cursor)) throw new Failure("schema");
      cursors.add(cursor);
    }
    if (cursor) throw new Failure("schema");
    verifyCatalog(tools);
  } catch (error) {
    await client.close().catch(() => undefined);
    throw discoverySize.signal.aborted ? new Failure("size") : classify(error, discoverySignal);
  }
  return {
    close: () => client.close(),
    async call(name, args, parent) {
      const validated = filingArgs(name, args);
      const oversized = new AbortController();
      const signal = AbortSignal.any([runSignal, parent, AbortSignal.timeout(timeout), oversized.signal]);
      try {
        signal.throwIfAborted();
        const result = await requestContext.run({ signal, oversized }, () => client.callTool({ name, arguments: validated }, undefined, { signal, timeout }));
        filingPayload(name, result, validated);
        return result;
      } catch (error) { throw oversized.signal.aborted ? new Failure("size") : classify(error, signal); }
    },
  };
}
