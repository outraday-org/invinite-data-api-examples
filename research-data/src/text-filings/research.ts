// Evidence from the text answers of Data MCP 4.x. A passage page is the only proof: the answer is checked against the
// words of the passages the model was given (verbatim excerpt, its accession, section and block, the SEC address of
// that filing). Lists and search hits are leads, never proof.
import { stripVTControlCharacters } from "node:util";
import { Failure, type Dict, type FilingName, record, textFilingPayload } from "./contract.ts";

const maxPassageChars = 52_000;
const maxSources = 16;
const clean = (text: string) => stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩]/gu, "");
const marker = /\s*\{b\d{5,8}\}(?:\s*\[table unit: [^\]]*\])?/gu;
const normalize = (text: string) => clean(text).replace(marker, "").replace(/\s+/gu, " ").trim();
const str = (value: unknown) => typeof value === "string" ? value : undefined;
const link = /(?:https?:|www\.|\]\(|<[^>]*>)/iu;
const numbers = (text: string) => (text.replace(/\bS\d+\b/gu, "").match(/[+−-]?\d(?:[\d,]*\d)?(?:\.\d+)?%?/gu) ?? [])
  .map(number => number.replaceAll(",", "").replace("−", "-"));

type Source = { url: string; accession: string; section: string; passage: string };
export type Outcome = { status: "found" | "empty" | "incomplete"; data: unknown };

/** The filing's SEC index page as the answer links it; only the filing that was asked for. */
function indexUrl(text: string, accession: string): string | undefined {
  const match = /https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/(\d{18})\/(\d{10}-\d{2}-\d{6})-index\.htm/u.exec(text);
  return match && match[2] === accession && match[1] === accession.replaceAll("-", "") ? match[0] : undefined;
}

/** The call that reads on, as the answer states it: only its cursor is taken. */
const nextCursor = (text: string): string | undefined =>
  /Read on without a gap: read_filing \{[^\n]*"cursor":"([A-Za-z0-9._~=-]+)"\}/u.exec(text)?.[1] ??
  /More rows: pass cursor="([A-Za-z0-9._~=-]+)"/u.exec(text)?.[1];

/** The passage itself: without the heading line, page marks, paging notes and document links. */
function passageOf(text: string): string {
  const [body = ""] = text.split(/\n\n(?:Documents \(public links\):|Read on without a gap:|Showing the first |These are \d+)/u);
  return body.split("\n").slice(1).filter(line => !/^\[page \d+\]$/u.test(line)).join("\n").trim();
}

const excerptBlock = (passage: string, excerpt: string): string | undefined => {
  for (const line of passage.split("\n")) {
    if (normalize(line).includes(excerpt)) return /\{(b\d{5,8})\}/u.exec(line)?.[1];
  }
};

export class TextEvidence {
  readonly #sources = new Map<string, Source>();
  #id = 0;

  finishTurn() {
    while (this.#sources.size > maxSources) this.#sources.delete(this.#sources.keys().next().value!);
  }

  receive(name: FilingName, args: Dict, result: unknown): Outcome {
    const text = clean(textFilingPayload(name, result));
    const more = nextCursor(text);
    const partial = /(?:^|\n)(?:Partial search|Coverage: partial|Coverage: pending)|### Failed parts/u.test(text);
    if (name !== "read_filing") {
      const empty = /(?:^|\n)\(no rows\)/u.test(text);
      return { status: partial ? "incomplete" : empty ? "empty" : "found", data: { text: text.slice(0, maxPassageChars), ...(more ? { cursor: more } : {}) } };
    }
    const accession = str(args.accession);
    const [head = "", second = ""] = text.split("\n");
    if (!accession) throw new Failure("arguments");
    if (/(?:^|\n)(?:Not held yet|Positions are not in the SEC data set)/u.test(text)) throw new Failure("missing");
    // An outline or a list of headings is for choosing what to read: nothing in it is a passage.
    if (/(?:^|\n)### (?:sections|documents)\n/u.test(text) || head.startsWith("Headings · ")) {
      if (!text.includes(accession)) throw new Failure("malformed");
      return { status: partial ? "incomplete" : "found", data: { outline: text.slice(0, maxPassageChars), ...(more ? { cursor: more } : {}) } };
    }
    const url = indexUrl(text, accession);
    if (!`${head}\n${second}`.includes(accession) || !url) throw new Failure("malformed");
    const passage = passageOf(text);
    if (!passage) throw new Failure("partial");
    if (passage.length > maxPassageChars) throw new Failure("size");
    this.#id += 1;
    const id = `S${this.#id}`;
    const section = str(args.section) ?? "passage";
    this.#sources.set(id, { url, accession, section, passage });
    // A page that stops early is still verbatim text; the cursor reads the rest.
    return { status: "found", data: [{ id, accession, section, url, passage, ...(more ? { cursor: more } : {}) }] };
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
    const cited = [...sources.values()].map(source => source.excerpt);
    // Require literal source support for the named issuer and reported numbers. This certifies no calculation.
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
    for (const id of sources.keys()) {
      const source = this.#sources.get(id)!;
      this.#sources.delete(id);
      this.#sources.set(id, source);
    }
    const cite = ([id, source]: [string, Source & { excerpt: string }]) => {
      const block = excerptBlock(source.passage, source.excerpt);
      return `${id} · ${source.accession} · section ${source.section}${block ? ` · ${block}` : ""} · ${source.url}\n  “${source.excerpt}”`;
    };
    return `${printed.join("\n")}\nPi's interpretation: ${prose}\n\nSources:\n${[...sources].map(cite).join("\n")}`;
  }
}
