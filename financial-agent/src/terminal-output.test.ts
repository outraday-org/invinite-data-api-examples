import assert from "node:assert/strict";
import { test } from "node:test";
import { compensationDocument, compensationFixture } from "./compensation-fixture.ts";
import { verifyCompensation, type VerifiedAnswer } from "./compensation-table.ts";
import { FILING, type FilingTransport } from "./filing-evidence.ts";
import { runNvidia } from "./nvidia-run.ts";
import { offlineModelResponse, offlineRead, offlineSearch } from "./offline-fixture.ts";
import { MODEL, QUESTION, TOOL_NAMES } from "./pi-session.ts";
import { renderTerminal } from "./terminal-output.ts";

const ansi = /\x1b|\x9b/u;
const values = ["$36,343,830", "$14,340,850", "$14,777,327"];

test("wide output aligns the three amounts, and narrow plain text keeps all rows and the exact URL", () => {
  const answer = verifyCompensation(compensationFixture());
  assert.equal(answer.kind, "verified");
  const wide = renderTerminal(answer);
  assert.match(wide, /^NVIDIA \| FY2026 \| Reported total compensation \(USD\)/u);
  const starts = wide.split("\n").filter(line => line.includes("$")).map(line => line.indexOf("$"));
  assert.equal(starts.length, 3);
  assert.equal(new Set(starts).size, 1);
  for (const width of [32, 22]) {
    const narrow = renderTerminal(answer, width);
    for (const value of values) assert.ok(narrow.includes(value));
    assert.ok(narrow.includes("Jensen Huang") && narrow.includes("Colette Kress") && narrow.includes("Ajay Puri"));
    assert.ok(narrow.split("\n").slice(0, -1).every(line => line.length <= width));
    assert.equal(narrow.split("\n").at(-1), FILING.url);
    assert.doesNotMatch(narrow, ansi);
  }
  assert.doesNotMatch(wide, ansi);
});

test("display text cannot move the cursor, switch direction, or inject output lines", () => {
  const answer = verifyCompensation(compensationFixture());
  assert.equal(answer.kind, "verified");
  const label = "Jensen Hui\u001b[0G\u0007‮\nng";
  const unsafe = { ...answer, rows: [{ name: label, dollars: 1 }] } as unknown as VerifiedAnswer;
  const rendered = renderTerminal(unsafe);
  assert.match(rendered, /Jensen Huing +\$1/u);
  assert.doesNotMatch(rendered, /\x1b|\x07|‮/u);
  assert.equal(renderTerminal({ kind: "refused", reason: "Denied\r\n\x1b[K." }), "Could not verify compensation: Denied.");
});

function setup({ partial = false, cancelAtRead = false } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const run = new AbortController();
  const terminal = { offline: true, width: 32, stdout: (line: string) => out.push(line), stderr: (line: string) => err.push(line) };
  const doc = compensationDocument();
  if (partial) doc.selection.truncated = true;
  const transport: FilingTransport = {
    async call(name) {
      if (name === "search_filings") return offlineSearch();
      if (cancelAtRead) run.abort();
      return offlineRead(doc);
    },
    async readExact() { assert.fail("Unexpected fallback"); },
  };
  let turn = 0;
  const fetcher: typeof fetch = async () => {
    const index = turn++;
    return offlineModelResponse(MODEL, index, TOOL_NAMES[index]);
  };
  return { out, err, go: () => runNvidia(transport, "offline-model-key", run.signal, terminal, fetcher) };
}

test("offline Pi tool events drive the same terminal handler as live", async () => {
  const { out, err, go } = setup();
  assert.equal(await go(), 0);
  assert.deepEqual(out.slice(0, 4), ["[OFFLINE FIXTURE — not a live run]", QUESTION, "Finding the filing…", "Opening the table…"]);
  assert.equal(out.length, 5);
  for (const value of values) assert.ok(out[4].includes(value));
  assert.match(out[4], /Source \(MCP\):/u);
  assert.equal(out[4].split("\n").at(-1), FILING.url);
  assert.doesNotMatch(out.join(""), /99,999,999|offline-model-key|Offline test fixture/u);
  assert.deepEqual(err, []);
});

test("plausible prose cannot rescue incomplete evidence, and cancellation never paints a successful answer", async () => {
  const partial = setup({ partial: true });
  assert.equal(await partial.go(), 1);
  assert.match(partial.err[0], /incomplete/u);
  assert.doesNotMatch(partial.out.join(""), /Reported total compensation \(USD\)|99,999,999/u);

  const stopped = setup({ cancelAtRead: true });
  assert.equal(await stopped.go(), 130);
  assert.match(stopped.err[0], /cancelled/u);
  assert.doesNotMatch(stopped.out.join(""), /Reported total compensation \(USD\)|99,999,999/u);
});
