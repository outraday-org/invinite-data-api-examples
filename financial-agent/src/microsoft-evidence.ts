import { Failure, object, payload, safeFailure, type FilingTransport } from "./filing-evidence.ts";

const reports = [
  { year: 2024, day: "2024-07-30", accession: "0000950170-24-087843", filename: "msft-20240630.htm",
    versionId: "d191daa0-fba6-5458-a445-350836c96938", first: 1337, last: 1337 },
  { year: 2025, day: "2025-07-30", accession: "0000950170-25-100235", filename: "msft-20250630.htm",
    versionId: "4fe9987e-a57a-596c-83f1-6a84a5ff1b91", first: 1181, last: 1217 },
] as const;
type Report = typeof reports[number];
const blockId = (n: number) => `b${String(n).padStart(5, "0")}`;
const url = (r: Report) => `https://www.sec.gov/Archives/edgar/data/789019/${r.accession.replaceAll("-", "")}/${r.filename}`;
const selector = (r: Report) => r.first === r.last ? blockId(r.last) : `${blockId(r.first)}-${blockId(r.last)}`;
const segments = ["Productivity and Business Processes", "Intelligent Cloud", "More Personal Computing", "Total"];
const measures = ["Revenue", "Cost of revenue", "Operating expenses", "Operating Income"];

export type MicrosoftSource = Readonly<{
  cik: "789019"; form: "10-K"; accession: string; filename: string; url: string;
  reportYear: 2024 | 2025; versionId: string; tableBlock: string; selection: string; basisBlock?: string;
}>;
export type MicrosoftRow = Readonly<{
  fiscalYear: 2024 | 2025; periodEnd: "2024-06-30" | "2025-06-30";
  basis: "FY2024-original" | "FY2025-segment-definition"; amount: number;
  currency: "USD"; sourceUnits: "millions"; segment: "Intelligent Cloud"; measure: "Operating Income";
  source: MicrosoftSource;
}>;
export type MicrosoftEvidence = Readonly<{ original: MicrosoftRow; recast: MicrosoftRow; current: MicrosoftRow }>;

export function matchesMicrosoftRow(row: MicrosoftRow | undefined, reportYear: 2024 | 2025, fiscalYear: 2024 | 2025) {
  const r = reports[reportYear === 2024 ? 0 : 1];
  const source = row?.source;
  return row && source && row.fiscalYear === fiscalYear && row.periodEnd === `${fiscalYear}-06-30` &&
    row.basis === (reportYear === 2024 ? "FY2024-original" : "FY2025-segment-definition") &&
    row.segment === "Intelligent Cloud" && row.measure === "Operating Income" && row.currency === "USD" && row.sourceUnits === "millions" &&
    Number.isSafeInteger(row.amount) && row.amount >= 0 && row.amount % 1_000_000 === 0 &&
    source.cik === "789019" && source.form === "10-K" && source.reportYear === reportYear && source.accession === r.accession &&
    source.filename === r.filename && source.versionId === r.versionId && source.tableBlock === blockId(r.last) &&
    source.url === url(r) && source.selection === selector(r) && source.basisBlock === (reportYear === 2025 ? "b01182" : undefined);
}

function checkSearch(result: unknown, r: Report) {
  const page = payload(result, "searchFilings");
  if (!Array.isArray(page.data) || page.data.length > 10 || typeof page.has_more !== "boolean" ||
    (page.has_more ? typeof page.next_cursor !== "string" || !page.next_cursor : page.next_cursor !== null)) throw new Failure("malformed");
  const meta = object(page.meta);
  const coverage = object(meta.coverage).state;
  const index = object(meta.index);
  if (typeof coverage !== "string" || !["complete", "partial", "pending"].includes(coverage) ||
    typeof index.completeness !== "string" || !["complete", "partial", "unknown"].includes(index.completeness) ||
    !Array.isArray(index.reasons) || !index.reasons.every(x => typeof x === "string")) throw new Failure("malformed");
  let found = false;
  for (const raw of page.data) {
    const hit = object(raw);
    if (hit.accession !== r.accession || hit.filename !== r.filename || hit.version_id !== r.versionId ||
      hit.form !== "10-K" || hit.filing_date !== r.day) throw new Failure("identity");
    const citation = object(hit.citation);
    const sourceUrl = object(citation.source).url;
    const mirror = typeof sourceUrl === "string" && sourceUrl.endsWith(r.filename) &&
      /^https:\/\/storage\.invinite\.com\/sec\/[a-f0-9]{32,64}\/(?![\s\S])/u.test(sourceUrl.slice(0, -r.filename.length));
    if (citation.accession !== r.accession || citation.filename !== r.filename || citation.version_id !== r.versionId ||
      (sourceUrl !== url(r) && !mirror)) throw new Failure("identity");
    if (!Array.isArray(hit.document_spans)) throw new Failure("malformed");
    for (const span of hit.document_spans) {
      const { blocks } = object(span);
      if (!Array.isArray(blocks)) throw new Failure("malformed");
      if (blocks.some(b => object(b).block_id === blockId(r.last))) found = true;
    }
  }
  // Partial index coverage is not proof of absence. A positive exact citation
  // is only a locator, and still needs a complete immutable selection below.
  if (!found) throw new Failure(page.has_more || coverage !== "complete" || index.completeness !== "complete" || index.reasons.length
    ? "incompleteSearch" : page.data.length ? "missingSearchCitation" : "noMatch");
}

const fiscalDate = (r: Report, stamp: unknown) => typeof stamp === "string" && stamp.startsWith(`${r.day}T`) && Number.isFinite(Date.parse(stamp));
function amount(cell: string) {
  if (!/^\$?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)$/u.test(cell)) throw new Failure("partial");
  const dollars = Number(cell.replace(/[$,]/gu, "")) * 1_000_000;
  if (!Number.isSafeInteger(dollars)) throw new Failure("partial");
  return dollars;
}

function readRows(result: unknown, r: Report): MicrosoftRow[] {
  const doc = object(payload(result, "getDocumentVersion").data);
  const version = object(doc.version);
  const source = object(doc.source);
  const selection = object(doc.selection);
  if (version.id !== r.versionId || version.accession !== r.accession || version.filename !== r.filename ||
    source.url !== url(r) || source.role !== "primary" || source.form !== "10-K" || !fiscalDate(r, source.filed_at) ||
    selection.blocks !== selector(r) || selection.first_ordinal !== r.first || selection.last_ordinal !== r.last) throw new Failure("identity");
  if (selection.status !== "ok" || selection.reason !== null || selection.truncated !== false || selection.next_block !== null ||
    !Array.isArray(doc.blocks) || doc.blocks.length !== r.last - r.first + 1) throw new Failure("partial");
  const blocks = doc.blocks.map((raw, i) => {
    const block = object(raw);
    const citation = object(block.citation);
    if (block.id !== blockId(r.first + i) || citation.version_id !== r.versionId || citation.block_id !== block.id) throw new Failure("identity");
    if (block.truncated === true) throw new Failure("partial");
    return block;
  });
  const evidence = blocks.at(-1)!;
  if (evidence.kind !== "table" || blocks.filter(b => b.kind === "table").length !== 1) throw new Failure("partial");
  if (r.year === 2025 && (blocks[0].kind !== "paragraph" || typeof blocks[0].text !== "string" ||
    !blocks[0].text.includes("The primary profitability measure used by the CODM to review segment operating results is operating income.") ||
    !blocks[0].text.includes("Productivity and Business Processes, Intelligent Cloud, and More Personal Computing.") ||
    blocks[1].kind !== "paragraph" || blocks[1].text !== "We have recast certain prior period amounts to conform to the way we internally manage and monitor our business. Refer to Note 1 – Accounting Policies for further information.")) throw new Failure("partial");

  // No Microsoft representation failure was observed; do not broaden access to
  // REST or parse a text preview if structured evidence is missing.
  if (!evidence.table) throw new Failure("partial");
  const table = object(evidence.table);
  const years = [r.year, r.year - 1, r.year - 2];
  const { columns, periods } = table;
  if (table.unit !== "USD" || table.scale !== "millions" || table.scale_text !== "(In millions)" ||
    table.truncated === true || table.continuation_of !== null || table.continued_by !== null ||
    !Array.isArray(columns) || columns.length !== 4 || columns[0] !== "(In millions) Year Ended June 30," ||
    !Array.isArray(periods) || periods.length !== 4 || periods[0] !== null ||
    !years.every((y, i) => columns[i + 1] === String(y) && periods[i + 1] === `Y:${y}`)) throw new Failure("partial");

  const labels = r.year === 2024 ? ["Revenue", ...segments, "Operating Income", ...segments]
    : segments.flatMap(segment => [segment, ...measures]);
  const rows = table.rows;
  if (!Array.isArray(rows) || rows.length !== labels.length) throw new Failure("partial");
  const values = rows.map((row, i) => {
    if (!Array.isArray(row) || row.length !== 4 || row[0] !== labels[i] || !row.every(x => typeof x === "string")) throw new Failure("partial");
    const cells = row.slice(1);
    if (r.year === 2024 ? i === 0 || i === 5 : i % 5 === 0) {
      if (cells.some(Boolean)) throw new Failure("partial");
      return [];
    }
    return cells.map(amount);
  });
  const amounts = values[r.year === 2024 ? labels.lastIndexOf("Intelligent Cloud") : labels.indexOf("Intelligent Cloud") + measures.length];
  const provenance: MicrosoftSource = Object.freeze({ cik: "789019", form: "10-K", accession: r.accession, filename: r.filename,
    reportYear: r.year, url: url(r), versionId: r.versionId, tableBlock: blockId(r.last), selection: selector(r),
    ...(r.year === 2025 ? { basisBlock: blockId(r.first + 1) } : {}) });
  const outputYears = r.year === 2024 ? [2024] as const : [2025, 2024] as const;
  return outputYears.map((year, i) => Object.freeze({ fiscalYear: year, periodEnd: year === 2024 ? "2024-06-30" : "2025-06-30",
    basis: r.year === 2024 ? "FY2024-original" : "FY2025-segment-definition", amount: amounts[i],
    currency: "USD", sourceUnits: "millions", segment: "Intelligent Cloud", measure: "Operating Income", source: provenance }));
}

export function microsoftWorkflow(transport: Pick<FilingTransport, "call">, runSignal: AbortSignal) {
  let phase: "initial" | "searching" | "found" | "reading" | "finished" = "initial";
  let failure: Failure | undefined;
  let evidence: MicrosoftEvidence | undefined;
  const signalFor = (signal?: AbortSignal) => AbortSignal.any([runSignal, ...(signal ? [signal] : []), AbortSignal.timeout(20_000)]);
  return {
    get evidence() { return evidence; }, get failure() { return failure; },
    async search(toolSignal?: AbortSignal) {
      if (phase !== "initial") throw (failure ??= new Failure("repeated"));
      phase = "searching";
      for (const r of reports) {
        const signal = signalFor(toolSignal);
        try {
          signal.throwIfAborted();
          const result = await transport.call("search_filings", { symbol: "MSFT", form: "10-K", q: "Intelligent Cloud operating income",
            mode: "lexical", filed_from: r.day, filed_to: r.day, limit: 10, response_format: "detailed" }, signal);
          signal.throwIfAborted();
          if (failure) throw failure;
          checkSearch(result, r);
        } catch (error) { throw (failure = safeFailure(error, signal)); }
      }
      phase = "found";
    },
    async read(toolSignal?: AbortSignal) {
      if (failure) throw failure;
      if (phase !== "found") throw (failure = new Failure(phase === "reading" || phase === "finished" ? "repeated" : "order"));
      phase = "reading";
      const rows = [];
      for (const r of reports) {
        const signal = signalFor(toolSignal);
        try {
          signal.throwIfAborted();
          const result = await transport.call("read_filing", { version_id: r.versionId, blocks: selector(r), response_format: "detailed" }, signal);
          signal.throwIfAborted();
          if (failure) throw failure;
          rows.push(...readRows(result, r));
        } catch (error) { throw (failure = safeFailure(error, signal)); }
      }
      const [original, current, recast] = rows;
      evidence = Object.freeze({ original, current, recast });
      phase = "finished";
    },
  };
}
