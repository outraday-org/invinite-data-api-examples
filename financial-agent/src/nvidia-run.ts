import { verifyCompensation, type CompensationAnswer } from "./compensation-table.ts";
import { safeFailure, type FilingTransport } from "./filing-evidence.ts";
import { collectEvidence, QUESTION, TOOL_NAMES } from "./pi-session.ts";
import { renderTerminal } from "./terminal-output.ts";

export type Terminal = {
  stdout(message: string): void;
  stderr(message: string): void;
  width?: number;
  offline?: boolean;
};

export function finish(answer: CompensationAnswer, terminal: Terminal, signal: AbortSignal): number {
  if (signal.aborted) answer = { kind: "refused", reason: safeFailure(signal.reason, signal).message };
  const output = renderTerminal(answer, terminal.width);
  if (answer.kind === "verified") {
    terminal.stdout(output);
    return 0;
  }
  terminal.stderr(output);
  return signal.aborted && signal.reason?.name !== "TimeoutError" ? 130 : 1;
}

export async function runNvidia(transport: FilingTransport, key: string, signal: AbortSignal, terminal: Terminal,
  fetchModel = globalThis.fetch): Promise<number> {
  if (terminal.offline) terminal.stdout("[OFFLINE FIXTURE — not a live run]");
  terminal.stdout(QUESTION);
  let answer: CompensationAnswer;
  try {
    const evidence = await collectEvidence(transport, key, signal, tool => {
      terminal.stdout(tool === TOOL_NAMES[0] ? "Finding the filing…" : "Opening the table…");
    }, fetchModel);
    answer = verifyCompensation(evidence);
  } catch (error) {
    answer = { kind: "refused", reason: safeFailure(error, signal).message };
  }
  return finish(answer, terminal, signal);
}
