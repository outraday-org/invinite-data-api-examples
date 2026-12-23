import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { brandHeader } from "./native-brand.ts";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { nativePiArgs } from "./native-agent.ts";
import { installFilingTools } from "./native-filing-extension.ts";
import { Failure, filingPayload } from "@invinite-examples/research-data/filing-contract";
import { answer } from "@invinite-examples/research-data/test-support/consumer-fixtures";
import { accession, readArgs, readResult, searchArgs, searchResult, url } from "./test-fixtures.ts";

test("launches the pinned native Pi CLI without other connections, coding tools, or persistent sessions", () => {
  const args = nativePiArgs("isolated-test-dir");
  assert.ok(existsSync(args[0]));
  assert.ok(existsSync(args.at(-1)!));
  for (const flag of ["--no-session", "--no-extensions", "--no-builtin-tools", "--no-mcp", "--no-context-files"]) {
    assert.ok(args.includes(flag));
  }
  assert.ok(!args.includes("--print"));
});

test("the native header renders the official logo without overflowing narrow terminals", () => {
  const svg = readFileSync(new URL("../assets/invinite-mark.svg", import.meta.url));
  assert.equal(createHash("sha256").update(svg).digest("hex"), "533fe7a13ab8fc1154f83a42cd235f77702b2eaa314daa58017937cf67780e67", "Resample the terminal logo when the SVG changes");
  const identity = (text: string) => text;
  for (const width of [8, 24, 50, 51, 67, 68, 109]) {
    const lines = brandHeader(width, identity, identity).map(stripVTControlCharacters);
    assert.ok(lines.every((line) => line.length <= width), `header fits ${width} columns`);
    if (width >= 51) {
      assert.ok(lines.some((line) => line.includes("Invinite Data")));
      assert.ok(lines.some((line) => /[█▀▄]/u.test(line)));
    }
  }
});

test("native extension exposes only local research and bounded filing operations", async (t) => {
  const toolMap = new Map<string, { execute(id: string, args: unknown): Promise<{ content: { text: string }[]; details: { label: string } }> }>();
  const hooks = new Map<string, (event?: { toolName: string }) => unknown>();
  const pi = {
    registerTool: (tool: NonNullable<ReturnType<typeof toolMap.get>> & { name: string }) => toolMap.set(tool.name, tool),
    on: (name: string, handler: (event?: { toolName: string }) => unknown) => hooks.set(name, handler),
  } as unknown as ExtensionAPI;
  const key = process.env.INVINITE_DATA_API_KEY;
  process.env.INVINITE_DATA_API_KEY = "offline-key";
  t.after(() => { if (key === undefined) delete process.env.INVINITE_DATA_API_KEY; else process.env.INVINITE_DATA_API_KEY = key; });
  let connectionCount = 0;
  let closeCount = 0;
  let partial = false;
  let refused: Record<string, unknown> | undefined;
  installFilingTools(pi, async () => {
    connectionCount++;
    return {
      async call(name, args) {
        // The transport checks every answer before it hands it over.
        if (refused) return filingPayload(name, refused);
        if (name === "search_filings") return searchResult();
        if (name === "list_filings") return { structuredContent: {
          ok: true, state: "complete", operations: ["listFilings"], next: "untrusted listing hint",
          data: [{ accession, form: "NT 10-Q", filing_date: "2026-02-01", internal: "untrusted field" }],
          has_more: partial, next_cursor: partial ? "cursor" : null, meta: { coverage: { state: "complete" } },
        } };
        const read = readResult();
        if (args && typeof args === "object" && "accession" in args) {
          read.structuredContent.operations.unshift("getFiling");
          Object.assign(read.structuredContent.data.selection, { blocks: null, pages: "1" });
        }
        return read;
      },
      async close() { closeCount++; },
    };
  });
  assert.deepEqual([...toolMap.keys()], ["load_skill", "search_filings", "list_filings", "read_filing"]);
  assert.deepEqual(hooks.get("tool_call")?.({ toolName: "bash" }), { block: true, reason: "This terminal only exposes read-only filing research tools." });
  assert.match((await toolMap.get("load_skill")!.execute("s", { name: "filing-research" })).content[0].text, /filing-research/u);
  await toolMap.get("search_filings")!.execute("a", searchArgs);
  const read = await toolMap.get("read_filing")!.execute("b", readArgs);
  assert.equal(JSON.parse(read.content[0].text).source, url);
  assert.doesNotMatch(read.details.label, /https|raw read preview/);
  const listing = toolMap.get("list_filings")!;
  const filters = { symbol: "EXAMPLE", form: "10-Q,NT 10-Q", filed_from: "2026-01-01" };
  assert.deepEqual(JSON.parse((await listing.execute("list", filters)).content[0].text), {
    status: "found", evidence: [{ accession, form: "NT 10-Q", filed: "2026-02-01" }],
  });
  partial = true;
  assert.equal(JSON.parse((await listing.execute("partial", filters)).content[0].text).status, "incomplete");
  await assert.rejects(listing.execute("unscoped", { form: "10-Q" }), { code: "arguments" });
  const readTool = toolMap.get("read_filing")!;
  assert.equal(JSON.parse((await readTool.execute("by-accession", { accession, pages: "1" })).content[0].text).source, url);
  await assert.rejects(readTool.execute("wrong-accession", { accession: "0001234567-26-000002", pages: "1" }), { code: "malformed" });
  await assert.rejects(readTool.execute("wrong-page", { accession, pages: "2" }), { code: "partial" });
  await assert.rejects(readTool.execute("large-range", { accession, pages: "1-3" }), { code: "arguments" });
  // A refusal reaches the model as one typed failure whose text says what to change, in our words.
  refused = answer("rate_limited");
  Object.assign(Object(refused.structuredContent).error, { operation_id: "listFilings", detail: "upstream detail" });
  refused.content = [{ type: "text", text: JSON.stringify(refused.structuredContent) }];
  await assert.rejects(listing.execute("throttled", filters), (error: unknown) => {
    assert.ok(error instanceof Failure);
    assert.equal(error.message, "Billing or rate limit prevented the request. Wait 2 s before asking again.");
    assert.deepEqual([error.code, error.refusal?.code, error.refusal?.action], ["limit", "rate_limited", "wait"]);
    return true;
  });
  refused = undefined;
  await hooks.get("session_shutdown")?.();
  assert.equal(connectionCount, 1);
  assert.equal(closeCount, 1);
});
