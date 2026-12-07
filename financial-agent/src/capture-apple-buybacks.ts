import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Capture the same offline CLI used in the terminal, not a second set of numbers.
// This entry point never forwards flags, credentials, or raw error traces.
if (process.argv.length !== 2) {
  console.error("This capture command only supports the offline Apple fixture; pass no arguments.");
  process.exitCode = 1;
} else {
  try {
    const transcript = execFileSync(process.execPath, [
      "--disable-warning=ExperimentalWarning",
      fileURLToPath(new URL("./demo-apple-buybacks.ts", import.meta.url)),
      "--offline",
    ], { encoding: "utf8", env: {}, stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });
    const logo = readFileSync(new URL("../assets/invinite-mark.svg", import.meta.url)).toString("base64");
    const text = transcript.trim().replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    process.stdout.write(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'">
<title>Pi Research Terminal</title>
<style>
:root {
  color-scheme: dark;
  --paper: #141816;
  --ink: #f8faf8;
  --muted: #bdc9c0;
  --rule: #303b33;
  --panel: #191e1a;
  --accent: #c1e3bd;
  --mono: ui-monospace, "SF Mono", Consolas, monospace;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.45 Inter, system-ui, sans-serif; }
main { max-width: 1200px; margin: auto; padding: 0 clamp(16px, 4.5vw, 72px) 32px; }
header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 20px 0; border-bottom: 1px solid var(--rule); }
.identity { display: flex; align-items: center; gap: 10px; font-weight: 650; color: var(--muted); }
.identity img { display: block; }
.mode { color: var(--accent); font: 12px var(--mono); letter-spacing: .06em; text-transform: uppercase; }
h1 { font-size: clamp(36px, 6vw, 75px); line-height: 1.03; letter-spacing: -.045em; margin: 24px 0 8px; }
p { margin: 0 0 18px; color: var(--muted); }
pre { margin: 0; padding: clamp(12px, 2.5vw, 24px); background: var(--panel); border: 1px solid var(--rule); font: clamp(12px, 1.7vw, 17px)/1.55 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
footer { margin-top: 20px; padding-top: 12px; border-top: 1px solid var(--rule); color: var(--muted); font-size: 13px; }
</style>
<main>
  <header>
    <div class="identity"><img src="data:image/svg+xml;base64,${logo}" alt="" width="28" height="28">Invinite Data</div>
    <span class="mode">Offline fixture</span>
  </header>
  <h1>Did Apple spend $100B?</h1>
  <p>Pi Research Terminal · Authorization vs. actual repurchases</p>
  <pre aria-label="Output from the offline Pi terminal">${text}</pre>
  <footer>Source: Apple’s SEC filings · This preview makes no live API calls.</footer>
</main>
</html>
`);
  } catch {
    console.error("Could not generate the offline Apple demo preview.");
    process.exitCode = 1;
  }
}
