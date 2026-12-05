// Synthetic offline data shaped like the local contract, not a deployed response.
import { FILING, SEARCH } from "./filing-evidence.ts";

export const offlineBlock = () => ({
  id: FILING.block, kind: "table", text: "Offline test fixture",
  citation: { version_id: FILING.version_id, block_id: FILING.block },
  table: { columns: ["Name", "Year", "Total ($)"], rows: [["Example", "2026", "100"]], unit: "USD" },
});
export const offlineDocument = (block: object = offlineBlock()) => ({
  version: { id: FILING.version_id, accession: FILING.accession, filename: FILING.filename },
  source: { form: FILING.form, url: String(FILING.url), role: "primary" },
  selection: { blocks: FILING.block, status: "ok", reason: null, truncated: false, next_block: null },
  blocks: [block],
});
export const offlineHit = () => ({
  version_id: FILING.version_id, form: FILING.form, accession: FILING.accession, filename: FILING.filename,
  document_spans: [{ blocks: [{ block_id: "b00690" }] }],
  citation: {
    version_id: FILING.version_id, accession: FILING.accession, filename: FILING.filename,
    source: { url: `https://storage.invinite.com/sec/${"a".repeat(32)}/${FILING.filename}` },
  },
});
export const offlineSearch = (hits: object[] = [offlineHit()]) => ({
  content: [{ type: "text", text: "Clipped preview (offline)" }],
  structuredContent: {
    operations: ["searchFilings"], data: hits, has_more: false, next_cursor: null as string | null, next: "offline",
    meta: { query: SEARCH.q, mode: SEARCH.mode, coverage: { state: "complete" }, index: { completeness: "complete", reasons: [] } },
  },
});
export const offlineRead = (body = offlineDocument()) => ({
  content: [{ type: "text", text: "Clipped preview (offline)" }],
  structuredContent: { operations: ["getDocumentVersion"], data: body, next: "offline" },
});

export function offlineModelResponse(model: string, turn: number, tool?: string) {
  const events = [
    { type: "message_start", message: { id: `msg_${turn}`, type: "message", role: "assistant", model,
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: tool
      ? { type: "tool_use", id: `toolu_${turn}`, name: tool, input: {} }
      : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: tool
      ? { type: "input_json_delta", partial_json: "{}" }
      : { type: "text_delta", text: "Unverified model prose: Jensen Huang was paid $99,999,999." } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } });
}
