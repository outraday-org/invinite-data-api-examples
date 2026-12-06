import assert from "node:assert/strict";
import { test } from "node:test";
import { microsoftWorkflow, type MicrosoftEvidence } from "./microsoft-evidence.ts";
import { microsoftOfflineTransport } from "./microsoft-fixture.ts";
import { compareMicrosoft, renderMicrosoft, runMicrosoft } from "./microsoft-run.ts";
import { offlineModelResponse } from "./offline-fixture.ts";
import { MICROSOFT_TOOLS, MODEL } from "./pi-session.ts";

async function evidence() {
  const run = microsoftWorkflow(microsoftOfflineTransport(), new AbortController().signal);
  await run.search(); await run.read();
  assert.ok(run.evidence);
  return run.evidence;
}

test("Microsoft compares exact amounts and rejects invalid periods, basis, currency, and zero denominators", async () => {
  const good = await evidence();
  const result = compareMicrosoft(good);
  assert.equal(result.comparable, 6_776 / 37_813);
  assert.equal(result.mixed, -4_995 / 49_584);
  assert.equal(result.evidence, good);
  for (const bad of [
    { ...good, original: { ...good.original, amount: 0 } },
    { ...good, recast: { ...good.recast, amount: 0 } },
    { ...good, recast: good.original }, { ...good, recast: good.current },
    { ...good, recast: { ...good.recast, currency: "EUR" } },
    { ...good, current: { ...good.current, periodEnd: "2025-03-31" } },
    { ...good, current: { ...good.current, source: { ...good.current.source, url: `${good.current.source.url}\u001b[0m\n` } } },
  ]) assert.throws(() => renderMicrosoft(bad as MicrosoftEvidence), { code: "partial" });
});

test("Microsoft renders comparable first with narrow plain-text sources using the real offline Pi path", async () => {
  const output: string[] = [];
  let turn = 0;
  const code = await runMicrosoft(microsoftOfflineTransport(), "offline", new AbortController().signal,
    { offline: true, width: 30, stdout: s => output.push(s), stderr: assert.fail }, async () => {
      const index = turn++;
      return offlineModelResponse(MODEL, index, MICROSOFT_TOOLS[index]);
    });
  assert.equal(code, 0);
  assert.equal(turn, 3);
  assert.equal(output[0], "[OFFLINE FIXTURE — not a live run]");
  assert.deepEqual(output.slice(2, 4), ["Finding both filings…", "Opening the tables and recast disclosure…"]);
  const summary = output[4];
  assert.match(summary, /^Comparable growth: \+17\.9%\nMixed basis — not comparable:\n  −10\.1%/u);
  assert.match(summary, /FY2024 as originally reported:[\s\S]*\$49\.584B[\s\S]*FY2024 recast in FY2025 report:[\s\S]*\$37\.813B[\s\S]*FY2025 on the same basis as recast:[\s\S]*\$44\.589B/u);
  assert.ok(summary.includes("\nhttps://www.sec.gov/Archives/edgar/data/789019/000095017024087843/msft-20240630.htm\n"));
  assert.ok(summary.endsWith("\nhttps://www.sec.gov/Archives/edgar/data/789019/000095017025100235/msft-20250630.htm"));
  assert.doesNotMatch(output.join("\n"), /\u001b|‮|Unverified model prose|b01217/u);
});

test("Microsoft cancellation and incomplete traces never render success", async () => {
  for (const cancel of [true, false]) {
    const controller = new AbortController();
    const output: string[] = [];
    const errors: string[] = [];
    const code = await runMicrosoft({ async call() { return assert.fail("No data call allowed"); } }, "offline", controller.signal,
      { stdout: s => output.push(s), stderr: s => errors.push(s) }, async () => {
        if (cancel) controller.abort();
        return offlineModelResponse(MODEL, 0);
      });
    assert.equal(code, cancel ? 130 : 1);
    assert.equal(output.length, 1);
    assert.match(errors[0], cancel ? /Run cancelled/u : /finished without retrieving/u);
  }
});
