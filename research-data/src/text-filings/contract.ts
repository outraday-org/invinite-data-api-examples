// The filing tools of Data MCP 4.x: seven-tool server, text answers, one `cursor` to read on. A success is its text
// block alone; only a refusal has the typed form `{ok: false, error}`. A program that needs exact fields reads the REST
// API.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import Value from "typebox/value";
import contract from "./tool-contract.json" with { type: "json" };
import { Failure, type Refusal, toolRefusal, type FilingName, record, type Dict } from "./envelope.ts";
import { type CatalogTool, connectMcp, schemaShape, type TransportPolicy } from "../mcp-transport.ts";

export { Failure, record, toolRefusal, type Dict, type FilingName };
export { filingNames, isFilingName, httpFailure, safeFailure, type FilingTransport, type Refusal } from "./envelope.ts";

const only = { additionalProperties: false };
const date = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const company = Type.String({ pattern: "^(?:[A-Za-z][A-Za-z0-9.-]{0,15}|[0-9]{1,10})$" });
const form = Type.String({ pattern: "^[A-Z0-9/-]+(?: [A-Z0-9/-]+)*(?:,[A-Z0-9/-]+(?: [A-Z0-9/-]+)*){0,3}$", maxLength: 64 });
const limit = Type.Integer({ minimum: 1, maximum: 10 });
const cursor = Type.String({ minLength: 8, maxLength: 4_000, pattern: "^[A-Za-z0-9._~=-]+$" });

export const searchSchema = Type.Object({
  q: Type.String({ minLength: 2, maxLength: 256 }), company: Type.Optional(company), form: Type.Optional(form),
  from: Type.Optional(date), to: Type.Optional(date), limit: Type.Optional(limit), cursor: Type.Optional(cursor),
}, only);
export const listSchema = Type.Object({
  company, form: Type.Optional(form), from: Type.Optional(date), to: Type.Optional(date),
  limit: Type.Optional(limit), cursor: Type.Optional(cursor),
}, only);
const accession = Type.String({ pattern: "^[0-9]{10}-[0-9]{2}-[0-9]{6}$" });
export const readSchema = Type.Object({
  accession,
  document: Type.Optional(Type.String({ pattern: "^[\\w][\\w.-]{0,127}$" })),
  // An item (1A, 7), a title fragment, or block ids (b120-b160,b210).
  section: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
  view: Type.Optional(Type.Union([Type.Literal("text"), Type.Literal("headings")])),
  cursor: Type.Optional(cursor),
}, only);

const validDate = (input: string | undefined) => {
  if (input === undefined) return true;
  const timestamp = Date.parse(input);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === input;
};

export function textFilingArgs(name: string, value: unknown): Dict {
  const args = record(value);
  if (!args || Object.values(args).some(v => typeof v === "string" && (!v.trim() || /[\u0000-\u001f\u007f]/u.test(v)))) throw new Failure("arguments");
  const window = () => {
    const { from, to } = args as { from?: string; to?: string };
    return validDate(from) && validDate(to) && !(from && to && from > to);
  };
  if (name === "search_filings" && Value.Check(searchSchema, args) && window()) return { limit: 10, ...args };
  if (name === "list_filings" && Value.Check(listSchema, args) && window()) return { limit: 10, ...args };
  if (name === "read_filing" && Value.Check(readSchema, args)) return { ...args };
  if (name !== "search_filings" && name !== "list_filings" && name !== "read_filing") throw new Failure("refused");
  throw new Failure("arguments");
}

/**
 * The pinned shape still holds in the served one. The server may add an optional argument or a further enum value (it does
 * with minor versions); what is pinned stays as it is, and nothing new becomes required.
 */
function stillHolds(pinned: unknown, served: unknown, key = ""): boolean {
  if (Array.isArray(pinned)) {
    if (!Array.isArray(served)) return false;
    if (key === "enum") return pinned.every(value => served.includes(value));
    if (key === "required") return pinned.length === served.length && pinned.every(value => served.includes(value));
    return isDeepStrictEqual(pinned, served);
  }
  const mine = record(pinned), theirs = record(served);
  if (!mine || !theirs) return isDeepStrictEqual(pinned, served);
  const added = Object.keys(theirs).filter(name => !(name in mine));
  return (key === "properties" || added.length === 0) && Object.keys(mine).every(name => stillHolds(mine[name], theirs[name], name));
}

/** The server's tools must still take the pinned arguments; descriptions may change, optional additions too. */
export function verifyTextCatalog(catalog: readonly CatalogTool[]): void {
  for (const expected of contract) {
    const tools = catalog.filter(tool => tool.name === expected.name);
    if (tools.length !== 1 || tools[0].execution?.taskSupport === "required") throw new Failure("schema");
    const { name, inputSchema, annotations } = tools[0];
    if (!stillHolds(expected, schemaShape({ name, inputSchema, annotations }))) throw new Failure("schema");
  }
}

type Inputs = Readonly<Record<string, object | undefined>>;
const inputs: Record<string, Inputs> = Object.fromEntries(contract.map(tool => [tool.name, tool.inputSchema.properties as unknown as Inputs]));

const failureOf = new Map<string, ConstructorParameters<typeof Failure>[0]>(Object.entries({
  unauthorized: "credentials", forbidden: "denied", plan_required: "denied",
  insufficient_credits: "limit", free_ip_credits_exhausted: "limit", rate_limited: "limit", free_ip_rate_limited: "limit",
  unknown_parameter: "arguments", invalid_parameter: "arguments", cursor_mismatch: "arguments", restart_required: "arguments",
  ambiguous_name: "missing", not_found: "missing", not_covered: "missing", excluded: "missing", result_too_large: "size",
  unavailable: "transport", internal: "transport",
} as const));

/** What to change, in our words: only argument names of the pinned contract are repeated. */
function fixFor(name: FilingName, refusal: Refusal): string {
  if (refusal.action === "wait" && refusal.retryAfterMs !== undefined) return `Wait ${Math.ceil(refusal.retryAfterMs / 1000)} s before asking again.`;
  return refusal.arguments.flatMap(({ path, reason }) => {
    const field = path.slice(1);
    if (!Object.hasOwn(inputs[name], field)) return reason === "unknown_key" ? ["Remove the unknown argument."] : [];
    return [reason === "required" ? `Add ${field}.` : `Correct ${field}.`];
  }).join(" ");
}

/** The text of a successful answer; a refusal is a typed failure. */
export function textFilingPayload(name: FilingName, result: unknown): string {
  const envelope = record(result);
  if (!envelope) throw new Failure("malformed");
  if (envelope.isError === true) {
    const refusal = toolRefusal(result);
    throw new Failure(failureOf.get(refusal.code) ?? "refused", refusal, fixFor(name, refusal));
  }
  const first = Array.isArray(envelope.content) ? record(envelope.content[0]) : undefined;
  if (envelope.structuredContent !== undefined || first?.type !== "text" || typeof first.text !== "string" || !first.text.trim()) throw new Failure("malformed");
  return first.text;
}

export const textFilingPolicy: TransportPolicy<FilingName> = {
  // No tool of this roster declares an output schema; the validator still wants one pinned shape.
  outputSchemas: [{ type: "object" }],
  verify: verifyTextCatalog,
  args: textFilingArgs,
  payload: (name, result) => textFilingPayload(name, result),
};
export function connectTextFilingData(apiKey: string, signal: AbortSignal, fetcher = globalThis.fetch): Promise<{ call(name: FilingName, args: unknown, signal: AbortSignal): Promise<unknown>; close(): Promise<void> }> {
  return connectMcp(apiKey, signal, textFilingPolicy, fetcher);
}
