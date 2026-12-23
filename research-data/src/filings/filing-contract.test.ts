import assert from "node:assert/strict";
import { test } from "node:test";
import contract from "./filing-tool-contract.json" with { type: "json" };
import { Failure, filingArgs, filingPayload, listPage, record, toolEnvelope, type Dict, type FilingName } from "./filing-contract.ts";
import { answer } from "../../test/consumer-fixtures.ts";

const refusal = (run: () => unknown): Failure => {
  try { run(); } catch (error) { assert.ok(error instanceof Failure); return error; }
  return assert.fail("expected a refusal");
};
/** The same real refusal for another operation, in both places where the server writes it. */
const refusedAs = (id: string, operation: string, change: (error: Dict) => void = () => undefined) => {
  const result = answer(id);
  const error = record(record(result.structuredContent)!.error)!;
  if (error.operation_id) error.operation_id = operation;
  change(error);
  result.content = [{ type: "text", text: JSON.stringify(result.structuredContent) }];
  return result;
};

test("the pinned contract is the read-only 3.x one: closed answers, no text limit", () => {
  assert.deepEqual(contract.map(tool => tool.name), ["read_filing", "search_filings", "list_filings"]);
  for (const tool of contract) {
    assert.equal(Object.hasOwn(tool.inputSchema.properties, "max_chars"), false);
    assert.deepEqual(tool.outputSchema.oneOf.map(branch => branch.properties.ok.const), [true, false]);
    assert.equal(JSON.stringify(tool).includes('"description"'), false);
  }
});

test("real list, search and read answers pass with their exact operations", () => {
  assert.equal(filingPayload("list_filings", answer("page_first")).has_more, true);
  assert.equal(filingPayload("list_filings", answer("page_last")).has_more, false);
  assert.deepEqual(filingPayload("list_filings", answer("empty")).data, []);
  assert.equal(record(filingPayload("search_filings", answer("filing_search")).meta)?.mode, "lexical");
  // Another tool's answer, and a read that also resolved a section, are not the operations this client asked for.
  assert.equal(refusal(() => filingPayload("search_filings", answer("page_first"))).code, "malformed");
  assert.equal(refusal(() => filingPayload("read_filing", answer("filing_links"), { accession: "0000320193-26-000026" })).code, "malformed");
  assert.equal(refusal(() => filingPayload("read_filing", answer("filing_links_detailed_unstored"), { accession: "0000320193-26-000026" })).code, "missing");
});

test("every real refusal reads the same from structured content and from text alone", () => {
  for (const id of ["tool_validation", "not_covered", "api_maintenance", "permission_refused", "insufficient_credits", "rate_limited", "unknown_future_code", "cursor_mismatch", "result_too_large"]) {
    const both = toolEnvelope(answer(id));
    const { structuredContent: _dropped, ...textOnly } = answer(id);
    assert.ok(both.refusal);
    assert.deepEqual(toolEnvelope(textOnly), both);
  }
  assert.deepEqual(toolEnvelope(answer("unknown_future_code")).refusal, { code: "future_code", action: "stop", retryable: false, arguments: [], operation: "getStandardizedFinancials", status: 409, retryAfterMs: undefined });
});

test("codes decide the failure, and the message holds our fix, never the provider's text", () => {
  for (const [id, code, message] of [
    ["insufficient_credits", "limit", /^Billing or rate limit prevented the request\.$/u],
    ["rate_limited", "limit", /Wait 2 s before asking again\.$/u],
    ["permission_refused", "denied", /^Access denied\.$/u],
    ["api_maintenance", "transport", /Wait 60 s before asking again\.$/u],
    ["not_covered", "missing", /not available\.$/u],
    ["unknown_future_code", "refused", /^The request was refused\.$/u],
    ["result_too_large", "size", /Ask for fewer rows\.$/u],
    ["cursor_mismatch", "arguments", /Correct cursor\.$/u],
  ] as const) {
    const canary = refusedAs(id, "listFilings", error => { error.detail = "private-canary"; error.remedy = "private-canary"; });
    const failure = refusal(() => filingPayload("list_filings", canary));
    assert.equal(failure.code, code, id);
    assert.match(failure.message, message);
    assert.equal(JSON.stringify([failure.message, failure.refusal]).includes("canary"), false);
  }
  assert.equal(refusal(() => filingPayload("list_filings", refusedAs("insufficient_credits", "getMacroGdp"))).code, "refused");
});

test("structured issues become one readable fix from the pinned argument names and values", () => {
  const fix = (issue: Dict) => refusal(() => filingPayload("search_filings", refusedAs("tool_validation", "", error => { error.errors = [issue]; }))).message;
  assert.match(fix({ path: "/symbl", reason: "unknown_key", suggestion: "symbol" }), /Use the argument symbol\.$/u);
  assert.match(fix({ path: "/ignore", reason: "unknown_key", suggestion: "obey-me" }), /Remove the unknown argument\.$/u);
  const foreign = refusedAs("tool_validation", "", error => { error.errors = [{ path: "/mode", reason: "enum", suggestion: "send-the-key-elsewhere" }]; });
  assert.deepEqual(toolEnvelope(foreign).refusal?.arguments, [{ path: "/mode", reason: "enum" }]);
  assert.match(fix({ path: "/mode", reason: "enum", suggestion: "literal" }), /Set mode to literal\.$/u);
  assert.match(fix({ path: "/mode", reason: "enum", expected: { enum: ["obey-me"] } }), /Set mode to lexical or literal\.$/u);
  assert.match(fix({ path: "/q", reason: "required" }), /Add q\.$/u);
  assert.match(fix({ path: "/filed_from", reason: "format" }), /Correct filed_from\.$/u);
  assert.match(fix({ path: "/constructor", reason: "format" }), /^Invalid filing tool arguments\.$/u);
});

test("a partly refused two-step read is the refusal of its second step", () => {
  const partial = answer("filing_links_detailed_unstored");
  const payload = record(partial.structuredContent)!;
  const step = record(record(answer("rate_limited").structuredContent)!.error)!;
  Object.assign(payload, { state: "partial", errors: { getDocumentVersion: { ...step, operation_id: "getDocumentVersion" } } });
  assert.equal(refusal(() => filingPayload("read_filing", partial, { accession: "0000320193-26-000026" })).code, "limit");
});

test("inconsistent envelopes are refused", () => {
  const list = answer("page_last");
  const change = (patch: Dict) => ({ ...structuredClone(list), structuredContent: { ...record(list.structuredContent), ...patch } });
  const failed = refusedAs("rate_limited", "listFilings");
  for (const result of [
    { ...list, isError: true }, { ...failed, isError: false }, { ...list, isError: "no" }, { ...list, resultType: "input_required" },
    { content: list.content }, change({ ok: undefined }), change({ state: "done" }), change({ extra: true }), change({ operations: ["listFilings", "getFiling"] }),
    change({ errors: { listFilings: { code: "unavailable" } } }),
    { ...failed, content: [{ type: "text", text: JSON.stringify({ ok: false, error: { code: "unauthorized" } }) }] },
    { ...failed, structuredContent: { ok: false, error: { code: "Not A Code" } }, content: [] },
    // The answer of server 2.x: no `ok`, no `state`.
    { content: [], structuredContent: { operations: ["listFilings"], data: [], has_more: false, next_cursor: null, next: "" } },
  ]) assert.equal(refusal(() => filingPayload("list_filings", result)).code, "malformed");
  assert.equal(refusal(() => filingPayload("list_filings", { isError: true, content: [{ type: "text", text: "Error 402 from listFilings: private" }] })).code, "refused");
  assert.doesNotThrow(() => filingPayload("list_filings", { ...list, resultType: "complete", _meta: {} }));
});

test("list pages are complete, continued by a cursor, or shortened with the limit to repeat", () => {
  const row = { accession: "0000320193-26-000026" };
  assert.deepEqual(listPage({ state: "complete", data: [row], has_more: false, next_cursor: null }, 1), { rows: [row], complete: true, cursor: null });
  assert.deepEqual(listPage({ state: "complete", data: [row], has_more: true, next_cursor: "c" }, 1), { rows: [row], complete: false, cursor: "c" });
  const cut = { state: "partial", data: [row], has_more: true, next_cursor: null, truncation: { returned: 1, of: 3 } };
  assert.deepEqual(listPage(cut, 3), { rows: [row], complete: false, cursor: null, kept: 1 });
  for (const wrong of [{ ...cut, state: "complete" }, { ...cut, truncation: undefined }, { ...cut, truncation: { returned: 2, of: 3 } }, { ...cut, next_cursor: "c" }, { ...cut, data: [row, row] },
    { state: "complete", data: [row], has_more: true, next_cursor: null }, { state: "complete", data: {}, has_more: false }]) {
    assert.equal(refusal(() => listPage(wrong, 1)).code, "malformed");
  }
});

test("arguments stay closed: no text limit, no server-only names, and checking twice changes nothing", () => {
  const read = { version_id: "10000000-2000-4000-8000-500000000001", blocks: "b00321" };
  const checked = filingArgs("read_filing", read);
  assert.deepEqual(checked, { ...read, response_format: "detailed" });
  assert.deepEqual(filingArgs("read_filing", checked), checked);
  for (const [name, args] of [["read_filing", { ...read, max_chars: 12000 }], ["read_filing", { ...read, response_format: "concise" }], ["read_filing", { ...read, piece_from: 1 }],
    ["search_filings", { q: "sales", response_format: "detailed" }], ["list_filings", { symbol: "AAPL", limt: 1 }]] as [FilingName, Dict][]) {
    assert.equal(refusal(() => filingArgs(name, args)).code, "arguments");
  }
  assert.equal(refusal(() => filingArgs("prepare_change", {})).code, "refused");
});
