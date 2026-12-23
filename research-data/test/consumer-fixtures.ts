import fixtures from "./mcp-consumer-fixtures.json" with { type: "json" };

export const { protocols } = fixtures;
/** A copy of one real `tools/call` answer of the Data MCP server, by its case id. */
export function answer(id: string): Record<string, unknown> {
  const found = fixtures.cases.find(entry => entry.id === id);
  if (!found) throw new Error(`No fixture ${id}`);
  return structuredClone(found.result);
}
