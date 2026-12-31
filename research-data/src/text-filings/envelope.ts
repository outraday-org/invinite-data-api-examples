// What every Data MCP client of these examples shares: the typed failure and the one reading of a coded refusal.
import { isDeepStrictEqual } from "node:util";
import { type Dict, record } from "../record.ts";
import contract from "./tool-contract.json" with { type: "json" };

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

export const filingNames = ["search_filings", "list_filings", "read_filing"] as const;
export type FilingName = typeof filingNames[number];
export const isFilingName = (name: string): name is FilingName => filingNames.some(tool => tool === name);
export type FilingTransport = { call(name: FilingName, args: unknown, signal: AbortSignal): Promise<unknown> };
export { record, type Dict };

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
 * The coded refusal of a failed tool call, from the typed form or from its JSON text alone. A success is never read
 * here: it is text.
 */
export function toolRefusal(result: unknown): Refusal {
  const envelope = record(result);
  if (!envelope || envelope.isError !== true || (envelope.resultType !== undefined && envelope.resultType !== "complete")) throw new Failure("malformed");
  const structured = record(envelope.structuredContent);
  const first = Array.isArray(envelope.content) ? record(envelope.content[0]) : undefined;
  let text: Dict | undefined;
  try { text = first?.type === "text" ? record(JSON.parse(String(first.text))) : undefined; } catch { /* not the coded error */ }
  if (structured && text && !isDeepStrictEqual(structured, text)) throw new Failure("malformed");
  const failed = structured ?? text;
  if (!failed) throw new Failure("refused");
  if (failed.ok !== false) throw new Failure("malformed");
  return readRefusal(failed.error);
}
