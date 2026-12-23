import { stripVTControlCharacters } from "node:util";
import { Failure, filingPayload, listPage, maxBlocks, record, selectedBlocks, type Dict, type FilingName } from "./filing-contract.ts";

const blockId = /^b\d{5,8}$/u;
const maxEvidenceChars = 24_000;
const clean = (text: string) => stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩]/gu, "");
const normalize = (text: string) => clean(text).replace(/\s+/gu, " ").trim();
const str = (value: unknown) => typeof value === "string" ? value : undefined;
const link = /(?:https?:|www\.|\]\(|<[^>]*>)/iu;
const numbers = (text: string) => (text.replace(/\bS\d+\b/gu, "").match(/[+−-]?\d(?:[\d,]*\d)?(?:\.\d+)?%?/gu) ?? [])
  .map(number => number.replaceAll(",", "").replace("−", "-"));

function sourceUrl(value: unknown, version: Dict): string | undefined {
  const accession = str(version.accession);
  if (typeof value !== "string" || value.length > 512 || !accession || !/^\d{10}-\d{2}-\d{6}$/u.test(accession)) return;
  const match = /^https:\/\/(?:www\.)?sec\.gov\/Archives\/edgar\/data\/\d+\/(\d{18})\/(\w[\w.-]*)$/u.exec(value);
  if (match && match[1] === accession.replaceAll("-", "") && match[2] === version.filename) return value;
}

type Source = { url: string; block: string; passage: string; substantive: boolean };
export type Outcome = { status: "found" | "empty" | "incomplete"; data: unknown };

function readText(block: Dict): string | undefined {
  if (block.kind === "table") {
    const table = record(block.table);
    if (!table || table.truncated === true || table.continuation_of != null || table.continued_by != null ||
        !Array.isArray(table.rows) || !table.rows.length) throw new Failure("partial");
    const row = (value: unknown) => Array.isArray(value) && value.every(cell => typeof cell === "string") ? value.join(" | ") : undefined;
    const cells = table.rows.map(row);
    if (cells.some(value => value === undefined)) throw new Failure("partial");
    const units = [str(table.unit), str(table.scale)].filter(Boolean).join(" ");
    const periods = Array.isArray(table.periods) ? row(table.periods.map(p => str(p) ?? "")) : undefined;
    return [str(block.text), units, str(table.scale_text), row(table.columns), periods, ...cells].filter(Boolean).join("\n");
  }
  if (!str(block.text)?.trim()) return;
  return str(block.text);
}

export class ResearchEvidence {
  readonly #sources = new Map<string, Source>();
  #id = 0;

  finishTurn() {
    // Keep every result of the current turn until its answer has been validated.
    while (this.#sources.size > maxBlocks) this.#sources.delete(this.#sources.keys().next().value!);
  }

  receive(name: FilingName, args: Dict, result: unknown): Outcome {
    const payload = filingPayload(name, result, args);
    if (name === "list_filings") {
      const page = listPage(payload, Number(args.limit));
      const forms = typeof args.form === "string" ? args.form.split(",") : undefined;
      const rows = page.rows.map(value => {
        const row = record(value);
        const accession = str(row?.accession);
        const form = str(row?.form);
        const filed = str(row?.filing_date);
        const reportDate = str(row?.report_date);
        if (!accession || !/^\d{10}-\d{2}-\d{6}$/u.test(accession) || !form || !/^[A-Z0-9/ -]{1,32}$/u.test(form) ||
            (forms && !forms.includes(form)) || !filed || !/^\d{4}-\d{2}-\d{2}$/u.test(filed) ||
            (typeof args.filed_from === "string" && filed < args.filed_from) || (typeof args.filed_to === "string" && filed > args.filed_to)) throw new Failure("malformed");
        return { accession, form, filed, report_date: reportDate && /^\d{4}-\d{2}-\d{2}$/u.test(reportDate) ? reportDate : undefined };
      });
      const incomplete = !page.complete || record(record(payload.meta)?.coverage)?.state !== "complete";
      return { status: incomplete ? "incomplete" : rows.length ? "found" : "empty", data: rows };
    }
    if (name === "search_filings") {
      const page = listPage(payload, Number(args.limit));
      const meta = record(payload.meta);
      const index = record(meta?.index);
      const incomplete = !page.complete || record(meta?.coverage)?.state !== "complete" ||
        index?.completeness !== "complete" || !Array.isArray(index.reasons) || index.reasons.length !== 0;
      const hits = page.rows.flatMap(value => {
        const hit = record(value) ?? {};
        const cite = record(hit.citation);
        if (typeof hit.version_id !== "string" || hit.version_id.length !== 36 || cite?.version_id !== hit.version_id) return [];
        const spans = Array.isArray(hit.document_spans) ? hit.document_spans : [];
        const blocks = spans.flatMap(span => {
          const spanBlocks = record(span)?.blocks;
          return Array.isArray(spanBlocks) ? spanBlocks : [];
        }).map(block => record(block)?.block_id).filter(id => typeof id === "string" && blockId.test(id));
        return [{ version_id: hit.version_id, accession: str(cite.accession)?.slice(0, 20), form: str(hit.form)?.slice(0, 20),
          filed: str(hit.filing_date)?.slice(0, 30), blocks: [...new Set(blocks)].slice(0, 20), excerpt: str(hit.text)?.slice(0, 800) }];
      });
      return { status: incomplete || hits.length !== page.rows.length ? "incomplete" : hits.length ? "found" : "empty", data: hits };
    }

    // The server keeps whole blocks and says how many of how many: never quote a shortened passage as the passage.
    if (payload.state !== "complete" || payload.truncation !== undefined) {
      const cut = record(payload.truncation);
      const kept = Number.isSafeInteger(cut?.returned) && Number.isSafeInteger(cut?.of) ? `Only ${cut?.returned} of ${cut?.of} parts fit; read fewer blocks per call.` : "";
      throw new Failure("partial", undefined, kept);
    }
    const document = record(payload.data);
    // The server names the block members it leaves out. Without that note a block has to carry its citation.
    const uncited = /\bcitation\b/u.test(str(record(payload.left_out)?.members) ?? "");
    const version = record(document?.version);
    const selection = record(document?.selection);
    const source = record(document?.source);
    const url = version && sourceUrl(source?.url, version);
    if (!document || !version || !str(version.id) ||
        (args.version_id !== undefined && version.id !== args.version_id) ||
        (args.accession !== undefined && version.accession !== args.accession) ||
        !url || !Array.isArray(document.blocks)) throw new Failure("malformed");
    if (!selection || selection.status !== "ok" || selection.truncated !== false || selection.next_block || document.cut_members !== undefined || payload.has_more || payload.next_cursor ||
        (args.blocks !== undefined && selection.blocks !== args.blocks) ||
        (args.pages !== undefined && selection.pages !== args.pages)) throw new Failure("partial");
    if (document.blocks.length > maxBlocks) throw new Failure("size");
    const expected = typeof args.blocks === "string" ? selectedBlocks(args.blocks) : undefined;
    const seen = new Set<string>();
    // Members this reader does not use. A default for any other one would change what a block says without its saying so.
    const unused = ["footnote_links", "footnote_refs", "page_end", "xbrl"];
    if (Object.keys(record(document.block_defaults) ?? {}).some(member => !unused.includes(member))) throw new Failure("malformed");
    // Stated where it changes and on the first block; the answer is one page, so it is carried within it only.
    let path: unknown;
    const blocks = document.blocks.flatMap((value: unknown) => {
      const block = record(value);
      const citation = record(block?.citation);
      const id = str(block?.id);
      if (!block || !id || !blockId.test(id) || seen.has(id) || !str(block.kind) ||
          (block.citation === undefined ? !uncited : citation?.block_id !== id || citation.version_id !== version.id)) throw new Failure("malformed");
      if (expected && !expected.delete(id)) throw new Failure("malformed");
      seen.add(id);
      if (Object.hasOwn(block, "section_path")) path = block.section_path;
      if (block.truncated === true || block.cut_members !== undefined || record(block.table)?.cut_members !== undefined) throw new Failure("partial");
      const passage = readText(block);
      if (!passage) return [];
      const section = Array.isArray(path) ? path.filter(p => typeof p === "string").join(" / ") : "";
      return [{ url, block: id, passage: clean([section, passage].filter(Boolean).join("\n")), substantive: block.kind !== "heading" }];
    });
    if (!blocks.length || expected?.size) throw new Failure("partial");
    if (JSON.stringify(blocks).length > maxEvidenceChars) throw new Failure("size");
    const data = blocks.map(entry => {
      this.#id += 1;
      const id = `S${this.#id}`;
      this.#sources.set(id, entry);
      return { id, block: entry.block, passage: entry.passage, form: str(source?.form)?.slice(0, 20), accession: version.accession };
    });
    return { status: "found", data };
  }

  answer(text: string): string {
    const missing = "No supported answer: a usable filing passage and matching citation are required.";
    let answer: Dict | undefined;
    try { answer = record(JSON.parse(text)); } catch { return missing; }
    if (answer?.status === "missing") {
      switch (answer.reason) {
        case "scope": return "No supported answer: this agent only searches and reads public filings.";
        case "issuer": return "No supported answer: specify the issuer or ticker.";
        case "period": return "No supported answer: the reporting period could not be established.";
        case "units": return "No supported answer: the filing evidence did not establish the units.";
        default: return missing;
      }
    }
    const prose = clean(str(answer?.answer) ?? "").trim();
    const issuer = normalize(str(answer?.issuer) ?? "");
    if (!answer || answer.status !== "supported" || !prose || prose.length > 3_200 || link.test(prose) ||
        !issuer || issuer.length > 160 || link.test(issuer) ||
        !Array.isArray(answer.sources) || !answer.sources.length || answer.sources.length > 8) return missing;
    const sources = new Map<string, Source & { excerpt: string }>();
    for (const reference of answer.sources) {
      const ref = record(reference);
      const id = str(ref?.id);
      const excerpt = normalize(str(ref?.excerpt) ?? "");
      const source = id && this.#sources.get(id);
      if (!id || !source || excerpt.length < 8 || excerpt.length > 240 || link.test(excerpt) || !normalize(source.passage).includes(excerpt)) return missing;
      sources.set(id, { ...source, excerpt });
    }
    if (!Array.from(sources.values()).some(source => source.substantive)) return missing;
    const cited = [...sources.values()].map(source => source.excerpt);
    // Require literal source support for the named issuer and reported numeric tokens.
    // This does not certify calculations or the interpretation of a cited passage.
    const printed = [`Issuer: ${issuer}`];
    const occursInCitation = (value: string) => cited.some(excerpt => excerpt.toLowerCase().includes(value.toLowerCase()));
    if (!occursInCitation(issuer)) return missing;
    for (const [field, label] of [["period", "Reporting period"], ["units", "Units"]] as const) {
      if (answer[field] === undefined) continue;
      const value = normalize(str(answer[field]) ?? "");
      if (!value || value.length > 120 || !occursInCitation(value)) return missing;
      printed.push(`${label}: ${value}`);
    }
    const citedNumbers = new Set(cited.flatMap(numbers));
    if (numbers(prose).some(value => !citedNumbers.has(value))) return missing;
    for (const id of prose.match(/\bS\d+\b/gu) ?? []) if (!sources.has(id)) return missing;
    // Prefer recently cited passages over older, uncited passages for follow-ups.
    for (const id of sources.keys()) {
      const source = this.#sources.get(id)!;
      this.#sources.delete(id);
      this.#sources.set(id, source);
    }
    return `${printed.join("\n")}\nPi's interpretation: ${prose}\n\nSources:\n${[...sources].map(([id, source]) => `${id} · ${source.block} · ${source.url}\n  “${source.excerpt}”`).join("\n")}`;
  }
}
