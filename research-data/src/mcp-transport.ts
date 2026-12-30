import { DataRefusal } from "./budget.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { JsonSchemaValidator } from "@modelcontextprotocol/sdk/validation";
import Type from 'typebox';
import Value from 'typebox/value';
import contract from "./filings/filing-tool-contract.json" with { type: "json" };
import { Failure, filingArgs, filingPayload, httpFailure, safeFailure } from "./filings/filing-contract.ts";

const origin = "https://api.data.invinite.com";
export const mcpUrl = `${origin}/mcp`;
/** The read-only roster: with this header the server itself refuses changes, whatever a client asks for. */
const readOnlyHeader = { "x-invinite-readonly": "true" };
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

/** A schema without its prose: a reworded description is no contract change. */
export function schemaShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(schemaShape);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([key, child]) => key !== "description" || typeof child !== "string") // an argument may have that name
      .map(([key, child]) => [key, schemaShape(child)]));
  }
  return value;
}

/** Pinned contract data only: no references, functions, nonfinite values or unbounded schema walk. */
function supportedSchema(value: unknown, depth = 0, count = { nodes: 0 }): boolean {
  count.nodes += 1;
  if (depth > 32 || count.nodes > 4096) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(child => supportedSchema(child, depth + 1, count));
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.entries(value).every(([key, child]) => !['$ref', '$dynamicRef', '$recursiveRef', '$async'].includes(key) && supportedSchema(child, depth + 1, count));
}
/** Supported SDK provider seam. Unknown catalog schemas are REFUSED if used, never interpreted/compiled.
 * Interprets only cloned exact contract schemas via existing TypeBox Check, NOT Compile/Evaluate/AJV.
 * Extra unselected tools remain discoverable; they never acquire this consumer's execution authority. */
export function pinnedOutputValidator(schemas: readonly unknown[]): { getValidator<T>(schema: unknown): JsonSchemaValidator<T> } {
  if (!Array.isArray(schemas) || schemas.length < 1 || schemas.length > 32) throw new Failure('schema');
  const pinned = schemas.map(schema => {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema) || !supportedSchema(schema) || Buffer.byteLength(JSON.stringify(schema)) > 65536) throw new Failure('schema');
    const copy: unknown = structuredClone(schemaShape(schema));
    if (!copy || typeof copy !== 'object' || Array.isArray(copy)) throw new Failure('schema');
    return Object.fromEntries(Object.entries(copy));
  });
  return {
    getValidator<T>(schema: unknown): JsonSchemaValidator<T> {
      const selected = supportedSchema(schema) ? pinned.find(candidate => isDeepStrictEqual(candidate, schemaShape(schema))) : undefined;
      if (!selected) return () => ({ valid: false, data: undefined, errorMessage: 'schema_unsupported' });
      const trusted = Type.Unsafe<T>(selected);
      return input => {
        try {
          return Value.Check(trusted, input) ? { valid: true, data: input, errorMessage: undefined } : { valid: false, data: undefined, errorMessage: 'schema_output_invalid' };
        } catch { return { valid: false, data: undefined, errorMessage: 'schema_output_invalid' }; }
      };
    },
  };
}
/**
 * Closed reviewed `read_filing` rollout pins (backend `tasks/2-raw-xbrl-facts-and-notes` task 5):
 * accepts the exact pinned `filing-tool-contract.json` shape OR the exact reviewed post-rollout `read_filing`
 * inputSchema (adding `view` and the facts filters `axis`, `member`, `period_end_gte`, `period_end_lte`,
 * `dimensions`, `is_custom`). No validation is relaxed and no new tools are granted; retire after pin regeneration.
 */
const readFilingBase = contract[0];
const readFilingBaseProps = (readFilingBase.inputSchema as { properties: Record<string, unknown> }).properties;
const readFilingWithView = {
  ...readFilingBase,
  inputSchema: {
    ...readFilingBase.inputSchema,
    properties: {
      ...readFilingBaseProps,
      view: { type: "string", enum: ["text", "headings"] },
    },
  },
};
const readFilingWithFactsFilters = {
  ...readFilingBase,
  inputSchema: {
    ...readFilingBase.inputSchema,
    properties: {
      ...readFilingBaseProps,
      view: { type: "string", enum: ["text", "headings"] },
      axis: { type: "string" },
      member: { type: "string" },
      period_end_gte: { type: "string" },
      period_end_lte: { type: "string" },
      dimensions: { type: "string", enum: ["none", "any"] },
      is_custom: { type: "boolean" },
    },
  },
};
const reviewedToolPins = (expected: typeof contract[number]): readonly unknown[] =>
  expected.name === "read_filing" ? [expected, readFilingWithView, readFilingWithFactsFilters] : [expected];

export function verifyCatalog(catalog: readonly { name: string; inputSchema?: unknown; outputSchema?: unknown; annotations?: unknown; execution?: { taskSupport?: string } }[]) {
  for (const expected of contract) {
    const tools = catalog.filter(tool => tool.name === expected.name);
    if (tools.length !== 1 || tools[0].execution?.taskSupport === "required") throw new Failure("schema");
    const { name, inputSchema, outputSchema, annotations } = tools[0];
    const actual = schemaShape({ name, inputSchema, outputSchema, annotations });
    if (!reviewedToolPins(expected).some(pin => isDeepStrictEqual(actual, pin))) {
      throw new Failure("schema");
    }
  }
}

function classify(error: unknown, signal: AbortSignal): Failure | DataRefusal {
  if (error instanceof DataRefusal) return error;
  if (signal.aborted) return safeFailure(error, signal);
  if (error instanceof StreamableHTTPError && error.code) return httpFailure(error.code);
  if (error instanceof McpError) {
    if (error.code === ErrorCode.RequestTimeout) return new Failure("timeout");
    if (error.code === ErrorCode.InvalidRequest || error.code === ErrorCode.InvalidParams) return new Failure("malformed");
    return new Failure("refused");
  }
  return safeFailure(error);
}

export type TransportPolicy<Name extends string> = {
  outputSchemas: readonly unknown[];
  verify(catalog: Parameters<typeof verifyCatalog>[0]): void;
  args(name: string, value: unknown): Record<string, unknown>;
  payload(name: Name, result: unknown, args: Record<string, unknown>): unknown;
};
export const filingPolicy: TransportPolicy<import('./filings/filing-contract.ts').FilingName> = { outputSchemas: contract.map(tool => tool.outputSchema), verify: verifyCatalog, args: filingArgs, payload: filingPayload };
export function connectFilingData(apiKey: string, signal: AbortSignal, fetcher = globalThis.fetch): Promise<import('./filings/filing-contract.ts').FilingTransport & { close(): Promise<void> }> {
  return connectMcp(apiKey, signal, filingPolicy, fetcher);
}
export async function connectMcp<Name extends string>(apiKey: string, runSignal: AbortSignal, policy: TransportPolicy<Name>, fetcher = globalThis.fetch): Promise<{ call(name: Name, args: unknown, parent: AbortSignal): Promise<unknown>; close(): Promise<void> }> {
  const headers = { Authorization: `Bearer ${apiKey}`, ...readOnlyHeader };
  const client = new Client({ name: "pi-research-terminal", version: "0.1.0" }, { jsonSchemaValidator: pinnedOutputValidator(policy.outputSchemas) });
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
    for (let page = 0; page < 4; page += 1) {
      const response = await requestContext.run(discovery, () => client.listTools(cursor ? { cursor } : {}, { signal: discoverySignal, timeout }));
      tools.push(...response.tools);
      cursor = response.nextCursor;
      if (!cursor) break;
      if (cursor.length > 1024 || cursors.has(cursor)) throw new Failure("schema");
      cursors.add(cursor);
    }
    if (cursor) throw new Failure("schema");
    policy.verify(tools);
  } catch (error) {
    await client.close().catch(() => undefined);
    throw discoverySize.signal.aborted ? new Failure("size") : classify(error, discoverySignal);
  }
  return {
    close: () => client.close(),
    async call(name, args, parent) {
      const validated = policy.args(name, args);
      const oversized = new AbortController();
      const signal = AbortSignal.any([runSignal, parent, AbortSignal.timeout(timeout), oversized.signal]);
      try {
        signal.throwIfAborted();
        const result = await requestContext.run({ signal, oversized }, () => client.callTool({ name, arguments: validated }, undefined, { signal, timeout }));
        policy.payload(name, result, validated);
        return result;
      } catch (error) { throw oversized.signal.aborted ? new Failure("size") : classify(error, signal); }
    },
  };
}
