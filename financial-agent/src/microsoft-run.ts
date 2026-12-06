import { Failure, safeFailure, type FilingTransport } from "./filing-evidence.ts";
import { matchesMicrosoftRow, type MicrosoftEvidence } from "./microsoft-evidence.ts";
import type { Terminal } from "./nvidia-run.ts";
import { collectMicrosoftEvidence, MICROSOFT_QUESTION, MICROSOFT_TOOLS } from "./pi-session.ts";

export function compareMicrosoft(evidence: MicrosoftEvidence) {
  const { original, recast, current } = evidence;
  if (!matchesMicrosoftRow(original, 2024, 2024) || !matchesMicrosoftRow(recast, 2025, 2024) ||
    !matchesMicrosoftRow(current, 2025, 2025) || original.amount === 0 || recast.amount === 0) throw new Failure("partial");
  return {
    comparable: (current.amount - recast.amount) / recast.amount,
    mixed: (current.amount - original.amount) / original.amount,
    evidence,
  };
}

const percent = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "always" });
const billions = (dollars: number) => `$${(dollars / 1_000_000_000).toFixed(3)}B`;

export function renderMicrosoft(evidence: MicrosoftEvidence, width = 80) {
  const { comparable, mixed } = compareMicrosoft(evidence);
  const { original, recast, current } = evidence;
  const pct = (value: number) => percent.format(value).replace("-", "−");
  const lines = (label: string, value: string) => label.length + value.length + 2 <= width ? [`${label}: ${value}`] : [`${label}:`, `  ${value}`];
  return [
    ...lines("Comparable growth", pct(comparable)),
    ...lines("Mixed basis — not comparable", pct(mixed)),
    "", "Intelligent Cloud operating income",
    ...lines("FY2024 as originally reported", billions(original.amount)),
    ...lines("FY2024 recast in FY2025 report", billions(recast.amount)),
    ...lines("FY2025 on the same basis as recast", billions(current.amount)),
    "", "FY2024 10-K (SEC):", original.source.url,
    "FY2025 10-K (SEC):", current.source.url,
  ].join("\n");
}

export async function runMicrosoft(transport: Pick<FilingTransport, "call">, key: string, signal: AbortSignal,
  terminal: Terminal, fetchModel = globalThis.fetch): Promise<number> {
  if (terminal.offline) terminal.stdout("[OFFLINE FIXTURE — not a live run]");
  terminal.stdout(MICROSOFT_QUESTION);
  try {
    const evidence = await collectMicrosoftEvidence(transport, key, signal, tool => {
      terminal.stdout(tool === MICROSOFT_TOOLS[0] ? "Finding both filings…" : "Opening the tables and recast disclosure…");
    }, fetchModel);
    const output = renderMicrosoft(evidence, terminal.width);
    signal.throwIfAborted();
    terminal.stdout(output);
    return 0;
  } catch (error) {
    terminal.stderr(`Could not verify Microsoft operating income: ${safeFailure(error, signal).message}`);
    return signal.aborted && signal.reason?.name !== "TimeoutError" ? 130 : 1;
  }
}
