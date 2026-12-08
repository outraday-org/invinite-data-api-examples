// Half-block rendering of assets/invinite-mark.svg sampled at 12 × 12.
// A cell draws two vertical pixels so the rosette stays round without image-protocol support.
const mark = [
  "      ▄▄▄   ",
  "  ▄██ ███   ",
  "  ▀██ ▀▄▄█▄ ",
  " ███▄  ▄▀█▀ ",
  "   ▄▄█ ██▄  ",
  "   ▀█▀ ▀▀   ",
];
const brandGreen = "\x1b[38;2;33;134;53m";
const resetColor = "\x1b[39m";

export function brandHeader(width: number, title: (text: string) => string, secondary: (text: string) => string): string[] {
  const name = "Invinite Data";
  if (width < 51) return [title(name.slice(0, width)), ""];
  const hint = width >= 68 ? "Esc interrupt  ·  Ctrl+O tool details  ·  /quit exit" : "Ctrl+O tool details  ·  /quit exit";
  const words = ["", title(name), secondary("Financial Research Agent"), "", secondary(hint), ""];
  return ["", ...mark.map((row, i) => `${brandGreen}${row}${resetColor}  ${words[i]}`), ""];
}
