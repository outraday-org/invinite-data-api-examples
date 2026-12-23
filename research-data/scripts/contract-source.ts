import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { schemaShape } from "../src/mcp-transport.ts";

type Tool = { name: string; inputSchema: unknown; outputSchema: unknown; annotations: unknown };

/** The pinned part of each named tool, without prose and in the order asked for. Every tool must exist once and be read-only. */
export function pinnedTools(snapshot: unknown, names: readonly string[]): unknown[] {
  const { tools } = snapshot as { tools: Tool[] };
  return names.map(name => {
    const found = tools.filter(tool => tool.name === name);
    if (found.length !== 1) throw new Error(`The snapshot has ${found.length} tools named ${name}`);
    const { inputSchema, outputSchema, annotations } = found[0];
    if (!isDeepStrictEqual(annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false })) {
      throw new Error(`${name} is not a plain read`);
    }
    // The answer of server 3.x: a success or a coded refusal. An older snapshot must not become the pin.
    const branches = (outputSchema as { oneOf?: { properties?: { ok?: { const?: unknown } } }[] } | undefined)?.oneOf;
    if (!isDeepStrictEqual(branches?.map(branch => branch.properties?.ok?.const), [true, false])) throw new Error(`${name} has no answer with ok true and false`);
    return schemaShape({ name, inputSchema, outputSchema, annotations });
  });
}

/**
 * Reads published contract files of a Data API checkout as they are at one commit, never its working tree:
 * `--api <checkout> --commit <sha>`. `--check` compares the targets instead of writing them.
 */
export function sourcesFromCli<Name extends string>(files: Record<Name, string>): { sources: Record<Name, unknown>; check: boolean } {
  const { values: { api, commit, check = false } } = parseArgs({ options: { api: { type: "string" }, commit: { type: "string" }, check: { type: "boolean" } } });
  if (!api || !commit || !/^[0-9a-f]{7,40}$/u.test(commit)) throw new Error("Usage: --api <checkout> --commit <sha> [--check]");
  const read = (path: string): unknown => JSON.parse(execFileSync("git", ["-C", api, "show", `${commit}:reference/${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  const sources = Object.fromEntries(Object.entries<string>(files).map(([name, path]) => [name, read(path)])) as Record<Name, unknown>;
  return { sources, check };
}

export function writeOrCheck(target: URL, value: unknown, check: boolean): void {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  const name = target.pathname.split("/").at(-1);
  if (!check) writeFileSync(target, text);
  else if (readFileSync(target, "utf8") !== text) throw new Error(`${name} differs from its source`);
  console.log(`${createHash("sha256").update(text).digest("hex")}  ${name}`);
}
