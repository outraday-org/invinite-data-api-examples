import assert from "node:assert/strict";
import { test } from "node:test";
import { liveOptIn, readConfig } from "./demo.ts";
import { FILING, type FilingTransport } from "./filing-evidence.ts";
import { offlineModelResponse, offlineRead, offlineSearch } from "./offline-fixture.ts";
import { collectEvidence, makeSession, MODEL, TOOL_NAMES } from "./pi-session.ts";

const fakeTransport: FilingTransport = {
  async call(name) { return name === "search_filings" ? offlineSearch() : offlineRead(); },
  async readExact() { assert.fail("REST fallback should not be called"); },
};
const signal = () => new AbortController().signal;

test("CLI requires explicit opt-in and both independent credentials", () => {
  assert.equal(liveOptIn([]), false);
  assert.equal(liveOptIn(["--live", "other"]), false);
  assert.equal(liveOptIn(["--live"]), true);
  assert.equal(readConfig({ ANTHROPIC_API_KEY: "test" }, { INVINITE_DATA_API_KEY: "invd_XXX" }), undefined);
  assert.equal(readConfig({ INVINITE_DATA_API_KEY: "test" }), undefined);
});

test("a real in-memory Pi session exposes only the two wrappers", async () => {
  const { session } = await makeSession(fakeTransport, "offline-model-key", signal(), async () => assert.fail("Unexpected network request"));
  try { assert.deepEqual(session.getActiveToolNames().sort(), [...TOOL_NAMES].sort()); }
  finally { session.dispose(); }
});

test("a real Pi prompt over offline model responses hands off evidence and emits only tool events", async () => {
  const steps: string[] = [];
  let turn = 0;
  const checked: (() => void)[] = [];
  const result = await collectEvidence(fakeTransport, "offline-model-key", signal(), name => steps.push(name), async (input, init) => {
    checked.push(() => {
      assert.equal(new URL(String(input)).origin, "https://api.anthropic.com");
      assert.equal(init?.redirect, "error");
      assert.equal(new Headers(init!.headers).get("x-api-key"), "offline-model-key");
      const request = JSON.parse(String(init!.body));
      assert.equal(request.model, MODEL);
      assert.equal(request.thinking.type, "adaptive");
      assert.equal(request.fallbacks, "default");
      assert.deepEqual(request.tools.map((tool: { name: string }) => tool.name).sort(), [...TOOL_NAMES].sort());
      assert.ok(!JSON.stringify(request.messages).includes("Offline test fixture"));
      assert.ok(!JSON.stringify(request.messages).includes(FILING.version_id));
    });
    const index = turn++;
    return offlineModelResponse(MODEL, index, TOOL_NAMES[index]);
  }).finally(() => checked.forEach(check => check()));
  assert.equal(turn, 3);
  assert.deepEqual(steps, TOOL_NAMES);
  assert.equal(result.filing.url, FILING.url);
  assert.equal(result.block.id, FILING.block);
});

test("model errors are sanitized and never retried", async () => {
  let attempts = 0;
  await assert.rejects(collectEvidence(fakeTransport, "offline-model-key", signal(), () => assert.fail("Unexpected tool run"), async () => {
    attempts++;
    return Response.json({ error: { type: "rate_limit_error", message: "private error" } }, { status: 429 });
  }), { code: "limit", message: "Billing or rate limit prevented the request." });
  assert.equal(attempts, 1);
});
