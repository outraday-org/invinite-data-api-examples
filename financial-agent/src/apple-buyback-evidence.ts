import { Failure, object, payload, safeFailure, type FilingTransport } from "./filing-evidence.ts";

const cik = "0000320193";
const filings = {
  authorization: { form: "8-K", accession: "0000320193-25-000055", day: "2025-05-01",
    filename: "a8-kex991q2202503292025.htm", role: "exhibit", query: "additional program to repurchase" },
  repurchased: { form: "10-Q", accession: "0000320193-25-000057", day: "2025-05-02",
    filename: "aapl-20250329.htm", role: "primary", query: "208 million shares" },
} as const;
type Filing = typeof filings[keyof typeof filings];
const original = (f: Filing) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${f.accession.replaceAll("-", "")}/${f.filename}`;

class AppleSourceFailure extends Failure {
  constructor(filing: Filing, operation: "search_filings" | "read_filing", failure: Failure) {
    super(failure.code);
    const source = filing.form === "8-K" ? "8-K Exhibit 99.1" : "10-Q Note 7";
    this.message = `Could not ${operation === "search_filings" ? "locate" : "verify"} ${source} through Data MCP: ${failure.message}`;
  }
}

type Locator = Readonly<{ versionId: string; blockId: string }>;
type Source<F extends Filing> = Locator & Readonly<Pick<F, "form" | "accession" | "filename"> & { cik: typeof cik; url: string }>;
export type AppleBuybackEvidence = Readonly<{
  authorization: Readonly<{ kind: "authorization"; currency: "USD"; ceiling: number; announcedOn: string;
    source: Source<typeof filings.authorization> }>;
  repurchased: Readonly<{ kind: "repurchased"; currency: "USD"; amount: number; shares: number;
    periodMonths: number; periodEnd: string; source: Source<typeof filings.repurchased> }>;
}>;

function findPassage(result: unknown, f: Filing): Locator {
  const page = payload(result, "searchFilings");
  if (!Array.isArray(page.data) || page.data.length > 10 || typeof page.has_more !== "boolean" ||
    (page.has_more ? typeof page.next_cursor !== "string" || !page.next_cursor : page.next_cursor !== null)) throw new Failure("malformed");
  const meta = object(page.meta);
  const coverage = object(meta.coverage).state;
  const index = object(meta.index);
  if (typeof coverage !== "string" || !["complete", "partial", "pending"].includes(coverage) ||
    typeof index.completeness !== "string" || !["complete", "partial", "unknown"].includes(index.completeness) ||
    !Array.isArray(index.reasons) || !index.reasons.every(x => typeof x === "string")) throw new Failure("malformed");

  const matches = new Map<string, Locator>();
  for (const raw of page.data) {
    const hit = object(raw);
    // Search can return neighboring documents (e.g. the 8-K wrapper) in the same scope.
    if (hit.accession !== f.accession || hit.filename !== f.filename || hit.form !== f.form || hit.filing_date !== f.day) continue;
    const versionId = hit.version_id;
    const citation = object(hit.citation);
    const url = object(citation.source).url;
    const mirror = typeof url === "string" && url.endsWith(f.filename) &&
      /^https:\/\/storage\.invinite\.com\/sec\/[a-f0-9]{32,64}\/(?![\s\S])/u.test(url.slice(0, -f.filename.length));
    if (typeof versionId !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(versionId) ||
      citation.version_id !== versionId || citation.accession !== f.accession || citation.filename !== f.filename ||
      (url !== original(f) && !mirror)) throw new Failure("identity");
    if (!Array.isArray(hit.document_spans)) throw new Failure("malformed");
    if (page.has_more) throw new Failure("incompleteSearch");
    for (const rawSpan of hit.document_spans) {
      const { blocks } = object(rawSpan);
      if (!Array.isArray(blocks)) throw new Failure("malformed");
      for (const rawBlock of blocks) {
        const blockId = object(rawBlock).block_id;
        if (typeof blockId !== "string" || !/^b\d{5,}$/u.test(blockId)) throw new Failure("malformed");
        matches.set(`${versionId}:${blockId}`, { versionId, blockId });
      }
    }
  }
  if (matches.size === 1) return matches.values().next().value!;
  if (matches.size > 1) throw new Failure("partial");
  throw new Failure(page.has_more || coverage !== "complete" || index.completeness !== "complete" || index.reasons.length
    ? "incompleteSearch" : "noMatch");
}

function readPassage<F extends Filing>(result: unknown, f: F, locator: Locator) {
  const doc = object(payload(result, "getDocumentVersion").data);
  const version = object(doc.version);
  const source = object(doc.source);
  const selection = object(doc.selection);
  const ordinal = Number(locator.blockId.slice(1));
  if (version.id !== locator.versionId || version.accession !== f.accession || version.filename !== f.filename ||
    source.url !== original(f) || source.form !== f.form || source.role !== f.role ||
    selection.blocks !== locator.blockId || selection.first_ordinal !== ordinal || selection.last_ordinal !== ordinal) throw new Failure("identity");
  if (selection.status !== "ok" || selection.reason !== null || selection.truncated !== false || selection.next_block !== null ||
    !Array.isArray(doc.blocks) || doc.blocks.length !== 1) throw new Failure("partial");
  const block = object(doc.blocks[0]);
  const citation = object(block.citation);
  if (block.id !== locator.blockId || citation.block_id !== locator.blockId || citation.version_id !== locator.versionId) throw new Failure("identity");
  if (block.kind !== "paragraph" || block.truncated === true || typeof block.text !== "string") throw new Failure("partial");
  return { text: block.text.replace(/\s+/gu, " ").trim(), section: block.section_path, filedAt: source.filed_at,
    source: Object.freeze({ ...locator, cik, url: source.url as string, form: f.form, accession: f.accession, filename: f.filename }) as Source<F> };
}

function readAuthorization(result: unknown, locator: Locator): AppleBuybackEvidence["authorization"] {
  const { text, filedAt, source } = readPassage(result, filings.authorization, locator);
  const matches = [...text.matchAll(/\bThe board of directors has also authorized an additional program to repurchase up to \$(\d+(?:\.\d+)?) billion of the Company['’]s common stock\./giu)];
  // The exact exhibit is the May 1 press release. The board sentence carries
  // no date of its own; use the exhibit's SEC filing timestamp, not the 10-Q date.
  const announcedOn = typeof filedAt === "string" && Number.isFinite(Date.parse(filedAt)) ? filedAt.split("T")[0] : undefined;
  if (matches.length !== 1 || Number(matches[0][1]) !== 100 || announcedOn !== filings.authorization.day) throw new Failure("partial");
  return Object.freeze({ kind: "authorization", currency: "USD", ceiling: Number(matches[0][1]) * 1e9, announcedOn, source });
}

function readRepurchases(result: unknown, locator: Locator): AppleBuybackEvidence["repurchased"] {
  const { text, section, source } = readPassage(result, filings.repurchased, locator);
  if (!Array.isArray(section) || !section.some(s => typeof s === "string" && /^Note\s+7\b.*Shareholders['’] Equity$/iu.test(s.trim()))) throw new Failure("partial");
  const matches = [...text.matchAll(/\bDuring the (\w+) months ended (March \d{1,2}, \d{4}), the Company repurchased (\d+) million shares of its common stock for \$(\d+(?:\.\d+)?) billion\./giu)];
  if (matches.length !== 1) throw new Failure("partial");
  const [, months, end, shares, amount] = matches[0];
  const date = Date.parse(`${end} UTC`);
  if (months.toLowerCase() !== "six" || !Number.isFinite(date) || Number(shares) !== 208 || Number(amount) !== 48.3) throw new Failure("partial");
  const periodEnd = new Date(date).toISOString().slice(0, 10);
  if (periodEnd !== "2025-03-29") throw new Failure("partial");
  return Object.freeze({ kind: "repurchased", currency: "USD", amount: Math.round(Number(amount) * 1e9),
    shares: Number(shares) * 1e6, periodMonths: 6, periodEnd, source });
}

export function appleBuybackWorkflow(transport: Pick<FilingTransport, "call">, runSignal: AbortSignal) {
  let phase: "initial" | "searching" | "found" | "reading" | "finished" = "initial";
  let failure: Failure | undefined;
  let evidence: AppleBuybackEvidence | undefined;
  let authorization: Locator;
  let repurchased: Locator;

  async function call<T>(filing: Filing, name: Parameters<FilingTransport["call"]>[0], args: Parameters<FilingTransport["call"]>[1],
    validate: (result: unknown) => T, toolSignal?: AbortSignal): Promise<T> {
    const signal = AbortSignal.any([runSignal, ...(toolSignal ? [toolSignal] : []), AbortSignal.timeout(20_000)]);
    try {
      signal.throwIfAborted();
      if (failure) throw failure;
      const result = await transport.call(name, args, signal);
      signal.throwIfAborted();
      if (failure) throw failure;
      return validate(result);
    } catch (error) {
      throw (failure ??= new AppleSourceFailure(filing, name, safeFailure(error, signal)));
    }
  }
  const find = (f: Filing, signal?: AbortSignal) => call(f, "search_filings", { symbol: "AAPL", form: f.form,
    q: f.query, mode: "literal", filed_from: f.day, filed_to: f.day, limit: 10, response_format: "detailed" },
  result => findPassage(result, f), signal);
  const readArgs = (locator: Locator) => ({ version_id: locator.versionId, blocks: locator.blockId, response_format: "detailed" });

  return {
    get evidence() { return failure ? undefined : evidence; }, get failure() { return failure; },
    async search(signal?: AbortSignal) {
      if (failure) throw failure;
      if (phase !== "initial") throw (failure = new Failure("repeated"));
      phase = "searching";
      authorization = await find(filings.authorization, signal);
      repurchased = await find(filings.repurchased, signal);
      phase = "found";
    },
    async read(signal?: AbortSignal) {
      if (failure) throw failure;
      if (phase !== "found") throw (failure = new Failure(phase === "reading" || phase === "finished" ? "repeated" : "order"));
      phase = "reading";
      const a = await call(filings.authorization, "read_filing", readArgs(authorization), r => readAuthorization(r, authorization), signal);
      const b = await call(filings.repurchased, "read_filing", readArgs(repurchased), r => readRepurchases(r, repurchased), signal);
      if (failure) throw failure;
      evidence = Object.freeze({ authorization: a, repurchased: b });
      phase = "finished";
    },
  };
}
