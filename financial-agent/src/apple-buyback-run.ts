import type { AppleBuybackEvidence } from "./apple-buyback-evidence.ts";
import { wrap } from "./terminal-output.ts";
import { safeFailure, type FilingTransport } from "./filing-evidence.ts";
import type { Terminal } from "./nvidia-run.ts";
import { APPLE_QUESTION, APPLE_TOOLS, collectAppleBuybackEvidence } from "./pi-session.ts";

const date = (value: string, month: "short" | "long") =>
  new Intl.DateTimeFormat("en-US", { month, day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(value));
const billions = (dollars: number) => `$${dollars / 1e9}B`;

function renderAppleBuybacks({ authorization, repurchased }: AppleBuybackEvidence, width = 80) {
  const row = (label: string, value: string, when: string) => {
    const line = `${label} · ${value} · ${when}`;
    return line.length <= width ? [line] : [...wrap(`${label} · ${value}`, width), ...wrap(when, width - 2).map(s => `  ${s}`)];
  };
  return [
    "", ...wrap(`${billions(authorization.ceiling)} was an authorization, not reported spending.`, width), "",
    ...row("New authorization (up to)", billions(authorization.ceiling), date(authorization.announcedOn, "long")),
    "8-K Exhibit 99.1 (SEC):", authorization.source.url, "",
    ...row("Actual repurchases", billions(repurchased.amount),
      `${repurchased.periodMonths === 6 ? "six" : repurchased.periodMonths} months ended ${date(repurchased.periodEnd, "short")}`),
    "10-Q Note 7 (SEC):", repurchased.source.url, "",
    ...wrap("Those repurchases predate the new authorization.", width),
  ].join("\n");
}

export async function runAppleBuybacks(transport: Pick<FilingTransport, "call">, key: string, signal: AbortSignal,
  terminal: Terminal, fetchModel = globalThis.fetch): Promise<number> {
  if (terminal.offline) terminal.stdout("[OFFLINE FIXTURE — not a live run]");
  terminal.stdout(APPLE_QUESTION);
  try {
    const evidence = await collectAppleBuybackEvidence(transport, key, signal, tool => {
      terminal.stdout(tool === APPLE_TOOLS[0] ? "Finding both Apple filings…" : "Opening the exhibit and Note 7 passages…");
    }, fetchModel);
    const output = renderAppleBuybacks(evidence, terminal.width);
    signal.throwIfAborted();
    terminal.stdout(output);
    return 0;
  } catch (error) {
    const failure = safeFailure(error, signal);
    terminal.stderr(`Apple buyback evidence incomplete: ${failure.code === "missingEvidence" ? "Pi did not verify both passages." : failure.message}`);
    return signal.aborted && signal.reason?.name !== "TimeoutError" ? 130 : 1;
  }
}
