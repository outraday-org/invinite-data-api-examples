import Type from "typebox";
import Value from "typebox/value";
import contract from "./filing-tool-contract.json" with { type: "json" };

const messages = {
  credentials: "Invalid credentials.", denied: "Access denied.", limit: "Billing or rate limit prevented the request.",
  timeout: "Request timed out.", cancelled: "Research cancelled.", transport: "Connection or provider request failed.",
  refused: "The request was refused.", malformed: "Unexpected filing response format.",
  schema: "Required Data MCP tools are missing or incompatible.", arguments: "Invalid filing tool arguments.",
  partial: "Filing evidence is incomplete.", size: "Filing response exceeded the size limit.",
} as const;
export class Failure extends Error {
  readonly code: keyof typeof messages;
  constructor(code: keyof typeof messages) { super(messages[code]); this.code = code; }
}
export function httpFailure(status: number): Failure {
  switch (status) {
    case 401: return new Failure("credentials");
    case 403: return new Failure("denied");
    case 402: case 429: return new Failure("limit");
    case 408: case 504: return new Failure("timeout");
    default: return new Failure(status >= 400 && status < 500 ? "refused" : "transport");
  }
}
export function safeFailure(error: unknown, signal?: AbortSignal): Failure {
  if (signal?.aborted) return new Failure(signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled");
  return error instanceof Failure ? error : new Failure("transport");
}

const short = Type.String({ minLength: 1, maxLength: 100 });
const date = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const only = { additionalProperties: false };
const blockPattern = "^b[0-9]{5,8}(?:-b[0-9]{5,8})?(?:,b[0-9]{5,8}(?:-b[0-9]{5,8})?){0,4}$";
export const maxBlocks = 64;

export function selectedBlocks(selector: string): Set<string> {
  if (!new RegExp(blockPattern, "u").test(selector)) throw new Failure("arguments");
  const ids = new Set<string>();
  for (const range of selector.split(",")) {
    const [first, last = first] = range.split("-");
    const start = Number(first.slice(1));
    const end = Number(last.slice(1));
    if (start > end || end - start + 1 + ids.size > maxBlocks || first.length !== last.length) throw new Failure("arguments");
    for (let n = start; n <= end; n += 1) {
      const id = `b${String(n).padStart(first.length - 1, "0")}`;
      if (ids.has(id)) throw new Failure("arguments");
      ids.add(id);
    }
  }
  return ids;
}
export const searchSchema = Type.Object({
  q: Type.String({ minLength: 2, maxLength: 256 }), symbol: Type.Optional(short), form: Type.Optional(short),
  item: Type.Optional(short), filed_from: Type.Optional(date), filed_to: Type.Optional(date),
  mode: Type.Optional(Type.Union([Type.Literal("lexical"), Type.Literal("literal")])),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })),
}, only);
export const listSchema = Type.Object({
  symbol: Type.String({ pattern: "^(?:[A-Za-z][A-Za-z0-9.-]{0,15}|[0-9]{1,10})$" }),
  form: Type.Optional(Type.String({ pattern: "^[A-Z0-9/-]+(?: [A-Z0-9/-]+)*(?:,[A-Z0-9/-]+(?: [A-Z0-9/-]+)*){0,3}$", maxLength: 64 })),
  filed_from: Type.Optional(date), filed_to: Type.Optional(date),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })),
}, only);
const accession = Type.String({ pattern: "^[0-9]{10}-[0-9]{2}-[0-9]{6}$" });
const versionId = Type.String({ pattern: "^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$" });
const readFields = {
  blocks: Type.Optional(Type.String({ pattern: blockPattern })),
  pages: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,3}(?:-[1-9][0-9]{0,3})?$" })),
  max_chars: Type.Optional(Type.Integer({ minimum: 500, maximum: 12_000 })),
};
// Keep an object as the tool schema for providers that require an object at the root.
export const readSchema = Type.Object({
  version_id: Type.Optional(versionId), accession: Type.Optional(accession), ...readFields,
}, only);
export const filingNames = ["search_filings", "list_filings", "read_filing"] as const;
export type FilingName = typeof filingNames[number];
export const isFilingName = (name: string): name is FilingName => filingNames.some(tool => tool === name);
export type FilingTransport = { call(name: FilingName, args: unknown, signal: AbortSignal): Promise<unknown> };
export type Dict = Record<string, unknown>;
export const record = (value: unknown): Dict | undefined => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Dict : undefined;

const validDate = (input: string | undefined) => {
  if (input === undefined) return true;
  const timestamp = Date.parse(input);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === input;
};

export function filingArgs(name: string, value: unknown): Dict {
  if (!isFilingName(name)) throw new Failure("refused");
  const args = record(value);
  if (!args || Object.values(args).some(v => typeof v === "string" && (!v.trim() || /[\u0000-\u001f\u007f]/u.test(v)))) throw new Failure("arguments");
  if (name === "search_filings" && Value.Check(searchSchema, args)) {
    const { q, filed_from, filed_to } = args;
    if (q.trim().length >= 2 && validDate(filed_from) && validDate(filed_to) &&
        !(filed_from && filed_to && filed_from > filed_to)) return { limit: 10, ...args };
  }
  if (name === "list_filings" && Value.Check(listSchema, args)) {
    const { filed_from, filed_to } = args;
    if (validDate(filed_from) && validDate(filed_to) && !(filed_from && filed_to && filed_from > filed_to)) return { limit: 10, ...args };
  }
  if (name === "read_filing" && Value.Check(readSchema, args)) {
    const { accession: filing, version_id: version, blocks, pages } = args;
    if (Boolean(filing) === Boolean(version) || (blocks && pages) || (filing && !blocks && !pages)) throw new Failure("arguments");
    if (blocks) selectedBlocks(blocks);
    if (pages) {
      const [first, last = first] = pages.split("-").map(Number);
      if (first > last || last - first > 1) throw new Failure("arguments");
    }
    return { max_chars: 12_000, ...args, ...(version ? { version_id: version.toLowerCase() } : {}) };
  }
  throw new Failure("arguments");
}

const outputSchemas = Object.fromEntries(contract.map(tool => [tool.name, Type.Unsafe(tool.outputSchema)]));
export function filingPayload(name: FilingName, result: unknown, args?: Dict): Dict {
  const envelope = record(result);
  if (!envelope) throw new Failure("malformed");
  const operation = { search_filings: "searchFilings", list_filings: "listFilings", read_filing: "getDocumentVersion" }[name];
  const operations = name === "read_filing" && args?.accession ? ["getFiling", operation] : [operation];
  if (envelope.isError === true) {
    const first = Array.isArray(envelope.content) ? record(envelope.content[0]) : undefined;
    const match = first?.type === "text" && typeof first.text === "string" ? /^Error (\d{3})(?: \([\w-]+\))? from (\w+):/u.exec(first.text) : null;
    if (match && operations.includes(match[2])) throw httpFailure(Number(match[1]));
    throw new Failure("refused");
  }
  if (envelope.isError !== undefined && envelope.isError !== false) throw new Failure("malformed");
  const data = record(envelope.structuredContent);
  const returnedOperations = data?.operations;
  if (!data || !Value.Check(outputSchemas[name], data) || !Array.isArray(returnedOperations) ||
      returnedOperations.length !== operations.length || !operations.every((step, index) => returnedOperations[index] === step)) throw new Failure("malformed");
  return data;
}
