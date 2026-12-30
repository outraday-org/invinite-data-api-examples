import fixtures from "./mcp-consumer-fixtures.json" with { type: "json" };

export const { protocols } = fixtures;
/**
 * The server cuts a long value (`cut_members`) instead of refusing it, so no recorded read carries `result_too_large`
 * any more. The code is still its to send: the refusal is built from a recorded one.
 */
function tooLarge(): Record<string, unknown> {
  const { isError, structuredContent } = answer("cursor_mismatch") as { isError: boolean; structuredContent: { ok: false; error: object } };
  const refusal = { ...structuredContent, error: { ...structuredContent.error, code: "result_too_large", action: "edit" } };
  return { isError, structuredContent: refusal, content: [{ type: "text", text: JSON.stringify(refusal) }] };
}

/** A copy of one real `tools/call` answer of the Data MCP server, by its case id. */
export function answer(id: string): Record<string, unknown> {
  if (id === "result_too_large") return tooLarge();
  const found = fixtures.cases.find(entry => entry.id === id);
  if (!found) throw new Error(`No fixture ${id}`);
  return structuredClone(found.result);
}
