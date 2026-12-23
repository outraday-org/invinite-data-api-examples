import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import Value from "typebox/value";
import contract from "./filing-tool-contract.json" with { type: "json" };

const messages = {
  credentials: "Invalid credentials.", denied: "Access denied.", limit: "Billing or rate limit prevented the request.",
  timeout: "Request timed out.", cancelled: "Research cancelled.", transport: "Connection or provider request failed.",
  refused: "The request was refused.", malformed: "Unexpected filing response format.",
  schema: "Required Data MCP tools are missing or incompatible.", arguments: "Invalid filing tool arguments.",
  partial: "Filing evidence is incomplete.", size: "Filing response exceeded the size limit.",
  missing: "The issuer, filing or text is not available.",
} as const;
export class Failure extends Error {
  readonly code: keyof typeof messages;
  /** The coded error behind a refused tool call, when the server sent one. */
  readonly refusal?: Refusal;
  /** `fix` is our own sentence, never provider text. */
  constructor(code: keyof typeof messages, refusal?: Refusal, fix = "") {
    super(`${messages[code]}${fix && ` ${fix}`}`);
    this.code = code;
    this.refusal = refusal;
  }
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
  const given = record(value);
  // Added below to a read, and accepted back so that checked arguments can be checked again.
  const { response_format: format, ...args } = given ?? {};
  if (format !== undefined && (name !== "read_filing" || format !== "detailed")) throw new Failure("arguments");
  if (!given || Object.values(args).some(v => typeof v === "string" && (!v.trim() || /[\u0000-\u001f\u007f]/u.test(v)))) throw new Failure("arguments");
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
    // The size limit of a detailed answer is higher: more whole blocks arrive in one read.
    return { response_format: "detailed", ...args, ...(version ? { version_id: version.toLowerCase() } : {}) };
  }
  throw new Failure("arguments");
}

const actions = ["edit", "discover", "wait", "authenticate", "ask", "stop"] as const;
const reasons = ["unknown_key", "required", "type", "enum", "format", "range", "conflict", "limit"] as const;
/** One refused argument. The provider's sentences are not kept, and a suggestion only when it is a pinned name or value. */
export type RefusedArgument = { path: string; reason: typeof reasons[number]; suggestion?: string };
/** The coded error of a refused tool call. A code this client does not know is kept; an unknown action means stop. */
export type Refusal = {
  code: string; action: typeof actions[number]; retryable: boolean; arguments: RefusedArgument[];
  operation?: string; status?: number; retryAfterMs?: number;
};

type Inputs = Readonly<Record<string, object | undefined>>;
const inputs: Record<string, Inputs> = Object.fromEntries(contract.map(tool => [tool.name, tool.inputSchema.properties]));
const allowedValues = (argument: unknown): string[] => { const values = record(argument)?.enum; return Array.isArray(values) ? values.map(String) : []; };
const pinnedWords = new Set(Object.values(inputs).flatMap(tool => Object.entries(tool).flatMap(([name, argument]) => [name, ...allowedValues(argument)])));
const matching = (value: unknown, pattern: RegExp): string | undefined => typeof value === "string" && pattern.test(value) ? value : undefined;
const natural = (value: unknown): number | undefined => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
function readRefusal(value: unknown): Refusal {
  const error = record(value);
  const code = matching(error?.code, /^[a-z][a-z0-9_]{0,63}$/u);
  if (!error || !code) throw new Failure("malformed");
  const action = actions.find(known => known === error.action) ?? "stop";
  return {
    code, action, retryable: action === "wait" && error.retryable === true,
    operation: matching(error.operation_id, /^\w{1,64}$/u),
    status: natural(error.status), retryAfterMs: natural(error.retry_after_ms),
    arguments: (Array.isArray(error.errors) ? error.errors : []).slice(0, 8).flatMap(entry => {
      const issue = record(entry);
      const reason = reasons.find(known => known === issue?.reason);
      const path = matching(issue?.path, /^(?:\/[\w.~-]{1,64}){1,8}$/u);
      return reason && path ? [{ path, reason, ...(pinnedWords.has(String(issue?.suggestion)) ? { suggestion: String(issue?.suggestion) } : {}) }] : [];
    }),
  };
}

/**
 * The one reading of a tool result: a success with its `state`, or a coded refusal. A refusal is also read from the
 * JSON text when the host passes text only; a success never is, because its text is a rendering without the envelope.
 * A read whose second step was refused is that refusal: these clients need the whole answer.
 */
export function toolEnvelope(result: unknown): { success: Dict; refusal?: undefined } | { success?: undefined; refusal: Refusal } {
  const envelope = record(result);
  if (!envelope || (envelope.isError !== undefined && typeof envelope.isError !== "boolean") ||
      (envelope.resultType !== undefined && envelope.resultType !== "complete")) throw new Failure("malformed");
  const structured = record(envelope.structuredContent);
  if (envelope.isError !== true) {
    if (structured?.ok !== true || (structured.state !== "complete" && structured.state !== "partial")) throw new Failure("malformed");
    const refusedSteps = Object.values(record(structured.errors) ?? {});
    if (refusedSteps.length === 0) return { success: structured };
    if (structured.state !== "partial") throw new Failure("malformed");
    return { refusal: readRefusal(refusedSteps[0]) };
  }
  const first = Array.isArray(envelope.content) ? record(envelope.content[0]) : undefined;
  let text: Dict | undefined;
  try { text = first?.type === "text" ? record(JSON.parse(String(first.text))) : undefined; } catch { /* not the coded error */ }
  if (structured && text && !isDeepStrictEqual(structured, text)) throw new Failure("malformed");
  const failed = structured ?? text;
  if (!failed) throw new Failure("refused");
  if (failed.ok !== false) throw new Failure("malformed");
  return { refusal: readRefusal(failed.error) };
}

/** One page of a list. `kept` is set when the server shortened the page and withheld the cursor: ask again with this limit. */
export function listPage(payload: Dict, limit: number): { rows: unknown[]; complete: boolean; cursor: string | null; kept?: number } {
  const { data: rows, has_more: more, next_cursor: next, truncation } = payload;
  const cursor = typeof next === "string" && next ? next : null;
  if (!Array.isArray(rows) || rows.length > limit || typeof more !== "boolean" || (next != null && !cursor)) throw new Failure("malformed");
  if (payload.state === "partial") {
    const cut = record(truncation);
    if (!cut || cut.returned !== rows.length || !rows.length || !more || cursor) throw new Failure("malformed");
    return { rows, complete: false, cursor, kept: rows.length };
  }
  if (truncation !== undefined || (more && !cursor)) throw new Failure("malformed");
  return { rows, complete: !more && !cursor, cursor };
}

const failureOf = new Map<string, keyof typeof messages>(Object.entries({
  unauthorized: "credentials", forbidden: "denied", plan_required: "denied",
  insufficient_credits: "limit", free_ip_credits_exhausted: "limit", rate_limited: "limit", free_ip_rate_limited: "limit",
  unknown_parameter: "arguments", invalid_parameter: "arguments", cursor_mismatch: "arguments", restart_required: "arguments",
  ambiguous_name: "missing", not_found: "missing", not_covered: "missing", excluded: "missing", result_too_large: "size",
} as const));

/** What to change, said in our words: only argument names and values of the pinned contract are repeated. */
function fixFor(name: FilingName, refusal: Refusal): string {
  if (refusal.code === "result_too_large") return name === "read_filing" ? "Ask for fewer blocks or one page." : "Ask for fewer rows.";
  if (refusal.action === "wait" && refusal.retryAfterMs !== undefined) return `Wait ${Math.ceil(refusal.retryAfterMs / 1000)} s before asking again.`;
  return refusal.arguments.flatMap(({ path, reason, suggestion = "" }) => {
    const field = path.slice(1);
    if (reason === "unknown_key") return Object.hasOwn(inputs[name], suggestion) ? [`Use the argument ${suggestion}.`] : ["Remove the unknown argument."];
    if (!Object.hasOwn(inputs[name], field)) return [];
    if (reason === "required") return [`Add ${field}.`];
    const allowed = allowedValues(inputs[name][field]);
    if (reason === "enum" && allowed.length) return [`Set ${field} to ${allowed.includes(suggestion) ? suggestion : allowed.join(" or ")}.`];
    return [`Correct ${field}.`];
  }).join(" ");
}

const outputSchemas = Object.fromEntries(contract.map(tool => [tool.name, Type.Unsafe(tool.outputSchema)]));
export function filingPayload(name: FilingName, result: unknown, args?: Dict): Dict {
  const operation = { search_filings: "searchFilings", list_filings: "listFilings", read_filing: "getDocumentVersion" }[name];
  const operations = name === "read_filing" && args?.accession ? ["getFiling", operation] : [operation];
  const { success, refusal } = toolEnvelope(result);
  if (refusal) {
    // A refusal of an operation this read never runs says nothing about this read.
    if (refusal.operation !== undefined && !operations.includes(refusal.operation)) throw new Failure("refused", refusal);
    const code = failureOf.get(refusal.code) ?? (["unavailable", "internal"].includes(refusal.code) ? httpFailure(refusal.status ?? 503).code : "refused");
    throw new Failure(code, refusal, fixFor(name, refusal));
  }
  if (!Value.Check(outputSchemas[name], success)) throw new Failure("malformed");
  // The filing exists, but none of its documents has a stored text yet.
  if (operations.length === 2 && isDeepStrictEqual(success.operations, ["getFiling"])) throw new Failure("missing");
  if (!isDeepStrictEqual(success.operations, operations)) throw new Failure("malformed");
  return success;
}
