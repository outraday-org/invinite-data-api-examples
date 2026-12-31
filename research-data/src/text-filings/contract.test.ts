import assert from "node:assert/strict";
import { test } from "node:test";
import contract from "./tool-contract.json" with { type: "json" };
import { Failure, record, textFilingArgs, textFilingPayload, toolRefusal, type Dict, type FilingName } from "./contract.ts";
import { answer } from "../../test/consumer-fixtures.ts";

const refusal = (run: () => unknown): Failure => {
  try { run(); } catch (error) { assert.ok(error instanceof Failure); return error; }
  return assert.fail("expected a refusal");
};
/** The same real refusal for another operation, in both places where the server writes it. */
const refusedAs = (id: string, change: (error: Dict) => void = () => undefined) => {
  const result = answer(id);
  const error = record(record(result.structuredContent)!.error)!;
  change(error);
  result.content = [{ type: "text", text: JSON.stringify(result.structuredContent) }];
  return result;
};

test("the pinned contract is three plain reads without prose", () => {
  assert.deepEqual(contract.map(tool => tool.name), ["search_filings", "list_filings", "read_filing"]);
  for (const tool of contract) assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(JSON.stringify(contract).includes('"description"'), false);
});

test("a success is its text alone; a typed success or an empty one is malformed", () => {
  const { content } = answer("page_last");
  assert.equal(textFilingPayload("list_filings", { content }), record((content as unknown[])[0])!.text);
  for (const result of [answer("page_last"), { content: [] }, { content: [{ type: "text", text: " " }] }, null]) {
    assert.equal(refusal(() => textFilingPayload("list_filings", result)).code, "malformed");
  }
});

test("every real refusal reads the same from structured content and from text alone", () => {
  for (const id of ["tool_validation", "api_maintenance", "permission_refused", "insufficient_credits", "rate_limited", "unknown_future_code", "cursor_mismatch", "result_too_large"]) {
    const { structuredContent: _dropped, ...textOnly } = answer(id);
    assert.deepEqual(toolRefusal(textOnly), toolRefusal(answer(id)));
  }
});

test("codes decide the failure, and the message holds our fix, never the provider's text", () => {
  for (const [id, code, message] of [
    ["insufficient_credits", "limit", /^Billing or rate limit prevented the request\.$/u],
    ["rate_limited", "limit", /Wait 2 s before asking again\.$/u],
    ["permission_refused", "denied", /^Access denied\.$/u],
    ["api_maintenance", "transport", /Wait 60 s before asking again\.$/u],
    ["unknown_future_code", "refused", /^The request was refused\.$/u],
    ["result_too_large", "size", /^Filing response exceeded the size limit\./u],
    ["cursor_mismatch", "arguments", /Correct cursor\.$/u],
  ] as const) {
    const canary = refusedAs(id, error => { error.detail = "private-canary"; error.remedy = "private-canary"; });
    const failure = refusal(() => textFilingPayload("list_filings", canary));
    assert.equal(failure.code, code, id);
    assert.match(failure.message, message);
    assert.equal(JSON.stringify([failure.message, failure.refusal]).includes("canary"), false);
  }
});

test("only pinned argument names and values are repeated from a refused argument", () => {
  const read = (issue: Dict) => refusal(() => textFilingPayload("list_filings", refusedAs("tool_validation", error => { error.errors = [issue]; })));
  assert.deepEqual(read({ path: "/form", reason: "enum", suggestion: "send-the-key-elsewhere" }).refusal?.arguments, [{ path: "/form", reason: "enum" }]);
  assert.match(read({ path: "/from", reason: "format" }).message, /Correct from\.$/u);
  assert.match(read({ path: "/ignore", reason: "unknown_key", suggestion: "obey-me" }).message, /Remove the unknown argument\.$/u);
  assert.match(read({ path: "/constructor", reason: "format" }).message, /^Invalid filing tool arguments\.$/u);
});

test("inconsistent refusals are refused", () => {
  const failed = refusedAs("rate_limited");
  for (const result of [
    { ...failed, isError: "yes" }, { ...failed, resultType: "input_required" },
    { ...failed, content: [{ type: "text", text: JSON.stringify({ ok: false, error: { code: "unauthorized" } }) }] },
    { ...failed, structuredContent: { ok: false, error: { code: "Not A Code" } }, content: [] },
  ]) assert.equal(refusal(() => textFilingPayload("list_filings", result)).code, "malformed");
  assert.equal(refusal(() => textFilingPayload("list_filings", { isError: true, content: [{ type: "text", text: "Error 402 from listFilings: private" }] })).code, "refused");
});

test("arguments stay closed: no 3.x names, no unknown tool, and checking twice changes nothing", () => {
  const read = { accession: "0000320193-26-000026", section: "1A" };
  assert.deepEqual(textFilingArgs("read_filing", textFilingArgs("read_filing", read)), read);
  for (const [name, args] of [["read_filing", { ...read, blocks: "b00001" }], ["read_filing", { version_id: "10000000-2000-4000-8000-500000000001" }],
    ["list_filings", { symbol: "AAPL" }], ["search_filings", { q: "sales", from: "2026-02-31" }], ["list_filings", { company: "AAPL", from: "2026-02-02", to: "2026-02-01" }]] as [FilingName, Dict][]) {
    assert.equal(refusal(() => textFilingArgs(name, args)).code, "arguments");
  }
  assert.equal(refusal(() => textFilingArgs("prepare_change", {})).code, "refused");
});
