export const FILING = Object.freeze({
  cik: "1045810",
  accession: "0001045810-26-000036",
  form: "DEF 14A",
  filename: "nvda-20260512.htm",
  version_id: "548f7ec1-0bd6-5301-b060-6e3732829764",
  block: "b00692",
  url: "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000036/nvda-20260512.htm",
});
export const SEARCH = Object.freeze({
  symbol: "NVDA", form: FILING.form, q: "summary compensation table", mode: "lexical",
  filed_from: "2026-05-11", filed_to: "2026-05-13", limit: 10,
});
export const READ = Object.freeze({ version_id: FILING.version_id, blocks: FILING.block });

const messages = {
  credentials: "Invalid credentials.", denied: "Access denied.", limit: "Billing or rate limit prevented the request.",
  timeout: "Request timed out.", cancelled: "Run cancelled.", transport: "Connection or provider request failed.",
  refused: "The upstream service refused the request.", malformed: "Unexpected filing response format.",
  partial: "Filing evidence is incomplete.",
  incompleteSearch: "The pinned filing was not found on the bounded search page, and the results are incomplete.",
  missingSearchCitation: "The pinned filing matched, but no hit cited the expected heading or table block.",
  missingEvidence: "Pi finished without retrieving the exact table block.", identity: "The filing, version or block does not match the pinned source.",
  noMatch: "No matching filing on a complete search page.", order: "Find the filing before opening the table.",
  repeated: "This tool has already been attempted in this run.",
  schema: "Deployed filing tools do not match the checked-in contract.",
} as const;
export type FailureCode = keyof typeof messages;
export class Failure extends Error {
  readonly code: FailureCode;
  constructor(code: FailureCode) { super(messages[code]); this.code = code; }
}
export function httpFailure(status: number): Failure {
  switch (status) {
    case 401: return new Failure("credentials");
    case 403: return new Failure("denied");
    case 402: case 429: return new Failure("limit");
    case 408: case 504: return new Failure("timeout");
    default: return new Failure(status >= 400 && status < 500 ? "refused" : "transport");
  }
}
export function safeFailure(error: unknown, signal?: AbortSignal): Failure {
  if (signal?.aborted) return new Failure(signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled");
  return error instanceof Failure ? error : new Failure("transport");
}

export interface FilingTransport {
  call(name: "search_filings" | "read_filing", args: Readonly<Record<string, string | number>>, signal: AbortSignal): Promise<unknown>;
  readExact(signal: AbortSignal): Promise<unknown>;
}
type Dict = Record<string, unknown>;
export const object = (value: unknown): Dict => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Failure("malformed");
  return value as Dict;
};
export function payload(result: unknown, operation: string): Dict {
  const envelope = object(result);
  if (envelope.isError === true) {
    const first = Array.isArray(envelope.content) ? envelope.content[0] : undefined;
    if (first?.type === "text" && typeof first.text === "string") {
      const match = /^Error (\d{3})(?: \([\w-]+\))? from (\w+):/u.exec(first.text);
      if (match?.[2] === operation) throw httpFailure(Number(match[1]));
    }
    throw new Failure("refused");
  }
  if (envelope.isError !== undefined && envelope.isError !== false) throw new Failure("malformed");
  const data = object(envelope.structuredContent);
  if (!Array.isArray(data.operations) || data.operations.length !== 1 || data.operations[0] !== operation) {
    throw new Failure("malformed");
  }
  return data;
}

type SearchCitation = Pick<typeof FILING, "accession" | "filename" | "version_id"> & {
  block_id: "b00690" | typeof FILING.block;
  url: string;
};

export function isFilingSearchUrl(url: unknown): url is string {
  // Search may cite the public ingestion mirror; the exact read must attest the SEC original.
  return typeof url === "string" && (url === FILING.url ||
    /^https:\/\/storage\.invinite\.com\/sec\/[a-f0-9]{32,64}\/nvda-20260512\.htm$/u.test(url));
}

function findCitation(page: Dict): SearchCitation {
  if (!Array.isArray(page.data) || page.data.length > SEARCH.limit || typeof page.has_more !== "boolean" ||
    (page.has_more ? typeof page.next_cursor !== "string" || !page.next_cursor : page.next_cursor !== null)) {
    throw new Failure("malformed");
  }
  const meta = object(page.meta);
  const state = object(meta.coverage).state;
  const index = object(meta.index);
  if (typeof state !== "string" || !["complete", "partial", "pending"].includes(state) ||
      typeof index.completeness !== "string" || !["complete", "partial", "unknown"].includes(index.completeness) ||
      !Array.isArray(index.reasons) || !index.reasons.every(reason => typeof reason === "string")) {
    throw new Failure("malformed");
  }
  let wrongIdentity = false;
  let missingCitation = false;
  for (const raw of page.data) {
    const hit = object(raw);
    if (typeof hit.accession !== "string" || typeof hit.version_id !== "string" || typeof hit.filename !== "string") {
      throw new Failure("malformed");
    }
    if (hit.accession !== FILING.accession || hit.version_id !== FILING.version_id ||
        hit.filename !== FILING.filename || hit.form !== FILING.form) {
      wrongIdentity = true;
      continue;
    }
    const citation = object(hit.citation);
    const url = object(citation.source).url;
    if (citation.version_id !== FILING.version_id || citation.accession !== FILING.accession ||
        citation.filename !== FILING.filename || !isFilingSearchUrl(url)) {
      throw new Failure("identity");
    }
    if (!Array.isArray(hit.document_spans)) throw new Failure("malformed");
    for (const span of hit.document_spans) {
      const { blocks } = object(span);
      if (!Array.isArray(blocks)) throw new Failure("malformed");
      for (const rawBlock of blocks) {
        const block_id = object(rawBlock).block_id;
        if (block_id === "b00690" || block_id === FILING.block) {
          return { version_id: citation.version_id, accession: citation.accession, filename: citation.filename, url, block_id };
        }
      }
    }
    missingCitation = true;
  }
  if (missingCitation) throw new Failure("missingSearchCitation");
  if (page.has_more || state !== "complete" || index.completeness !== "complete" || index.reasons.length) {
    throw new Failure("incompleteSearch");
  }
  throw new Failure(wrongIdentity ? "identity" : "noMatch");
}

export type FilingEvidence = {
  filing: typeof FILING;
  searchCitation: SearchCitation;
  block: Dict;
  path: "mcp" | "rest";
};

function exactTable(body: unknown): { block: Dict; structured: boolean } {
  const doc = object(body);
  const version = object(doc.version);
  const source = object(doc.source);
  const selection = object(doc.selection);
  if (version.id !== FILING.version_id || version.accession !== FILING.accession || version.filename !== FILING.filename ||
      source.form !== FILING.form || source.role !== "primary" || source.url !== FILING.url || selection.blocks !== FILING.block) {
    throw new Failure("identity");
  }
  if (selection.status !== "ok" || selection.reason !== null || selection.truncated !== false || selection.next_block !== null) {
    throw new Failure("partial");
  }
  if (!Array.isArray(doc.blocks)) throw new Failure("malformed");
  if (doc.blocks.length !== 1) throw new Failure("partial");
  const block = object(doc.blocks[0]);
  const citation = object(block.citation);
  if (block.id !== FILING.block || citation.block_id !== FILING.block || citation.version_id !== FILING.version_id) {
    throw new Failure("identity");
  }
  if (block.kind !== "table" || block.truncated === true) throw new Failure("partial");
  if ("table" in block) {
    const table = object(block.table);
    if (!Array.isArray(table.columns) || !table.columns.every(cell => typeof cell === "string") ||
        !Array.isArray(table.rows) || !table.rows.every(row => Array.isArray(row) && row.length > 0 && row.every(cell => typeof cell === "string"))) {
      throw new Failure("malformed");
    }
    if (!table.rows.length || table.truncated === true) throw new Failure("partial");
    return { block, structured: true };
  }
  // Without positive representation evidence, absence may be upstream loss. Require
  // a self-contained HTML table in the structured body, not the text preview.
  const html = typeof block.html === "string" ? block.html.trim() : "";
  const rowCount = [...html.matchAll(/<tr[\s>]/giu)].length;
  const cellCount = [...html.matchAll(/<t[dh][\s>]/giu)].length;
  if (/^<table[\s>]/iu.test(html) && /<\/table>$/iu.test(html) &&
      rowCount >= 4 && rowCount === [...html.matchAll(/<\/tr>/giu)].length &&
      cellCount >= rowCount && cellCount === [...html.matchAll(/<\/t[dh]>/giu)].length) {
    return { block, structured: false };
  }
  throw new Failure("partial");
}

export function filingWorkflow(transport: FilingTransport, runSignal: AbortSignal) {
  let searchAttempted = false;
  let readAttempted = false;
  let searchCitation: SearchCitation | undefined;
  let evidence: FilingEvidence | undefined;
  let failure: Failure | undefined;

  function requestSignal(toolSignal?: AbortSignal) {
    return AbortSignal.any([runSignal, ...(toolSignal ? [toolSignal] : []), AbortSignal.timeout(20_000)]);
  }

  return {
    get evidence() { return evidence; },
    get failure() { return failure; },
    async search(toolSignal?: AbortSignal) {
      const signal = requestSignal(toolSignal);
      if (searchAttempted) throw new Failure("repeated");
      searchAttempted = true;
      try {
        signal.throwIfAborted();
        const result = await transport.call("search_filings", SEARCH, signal);
        signal.throwIfAborted();
        searchCitation = findCitation(payload(result, "searchFilings"));
      } catch (error) { throw (failure = safeFailure(error, signal)); }
    },
    async read(toolSignal?: AbortSignal) {
      if (!searchCitation) throw new Failure("order");
      if (readAttempted) throw new Failure("repeated");
      readAttempted = true;
      let signal = requestSignal(toolSignal);
      try {
        signal.throwIfAborted();
        const result = await transport.call("read_filing", READ, signal);
        signal.throwIfAborted();
        let match = exactTable(payload(result, "getDocumentVersion").data);
        let path: FilingEvidence["path"] = "mcp";
        if (!match.structured) {
          signal = requestSignal(toolSignal);
          signal.throwIfAborted();
          const response = await transport.readExact(signal);
          signal.throwIfAborted();
          match = exactTable(response);
          if (!match.structured) throw new Failure("partial");
          path = "rest";
        }
        evidence = { filing: FILING, searchCitation, block: match.block, path };
      } catch (error) { throw (failure = safeFailure(error, signal)); }
    },
  };
}
