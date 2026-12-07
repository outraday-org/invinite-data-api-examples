import { stripVTControlCharacters } from "node:util";
import type { CompensationAnswer } from "./compensation-table.ts";

function oneLine(text: string): string {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "");
}
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + word.length + 1 > width) { lines.push(line); line = ""; }
    line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

// Plain text on every display: no color or TTY dependencies and no hidden links.
export function renderTerminal(answer: CompensationAnswer, width = 80): string {
  if (answer.kind === "refused") return `Could not verify compensation: ${oneLine(answer.reason)}`;
  const subject = `${oneLine(answer.issuer)} | FY${answer.fiscalYear}`;
  const measure = `Reported total compensation (${answer.currency})`;
  const title = `${subject} | ${measure}`;
  const rows = answer.rows.map(row => ({ name: oneLine(row.name), amount: dollars.format(row.dollars) }));
  const nameWidth = Math.max(...rows.map(row => row.name.length));
  const amountWidth = Math.max(...rows.map(row => row.amount.length));
  const stacked = width < nameWidth + amountWidth + 2;
  return [
    ...(width < title.length ? [...wrap(subject, width), ...wrap(measure, width)] : [title]),
    "",
    ...rows.flatMap(({ name, amount }) => stacked ? [name, `  ${amount}`] : [name.padEnd(nameWidth) + "  " + amount.padStart(amountWidth)]),
    "",
    `Source (${answer.path === "mcp" ? "MCP" : "REST fallback"}):`,
    oneLine(answer.source.url),
  ].join("\n");
}
