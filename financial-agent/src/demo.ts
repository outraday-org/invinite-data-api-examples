import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { safeFailure } from "./filing-evidence.ts";

export const liveOptIn = (args: readonly string[]) => args.length === 1 && args[0] === "--live";
export const readConfig = (env: NodeJS.ProcessEnv, file: NodeJS.ProcessEnv = {}) => {
  const data = (env.INVINITE_DATA_API_KEY ?? file.INVINITE_DATA_API_KEY)?.trim();
  const model = (env.ANTHROPIC_API_KEY ?? file.ANTHROPIC_API_KEY)?.trim();
  return data && data !== "invd_XXX" && model ? { data, model } : undefined;
};

export async function main(demo: "nvidia" | "microsoft" | "apple-buybacks" = "nvidia") {
  const args = process.argv.slice(2);
  const offline = demo === "apple-buybacks" && (args.length === 0 || (args.length === 1 && args[0] === "--offline"));
  if (!offline && !liveOptIn(args)) {
    console.error(`Live calls are off. Opt in with npm run demo:${demo} -- --live (uses data credits and model tokens).`);
    return 1;
  }
  const interrupt = new AbortController();
  const abort = () => interrupt.abort();
  const signal = AbortSignal.any([interrupt.signal, AbortSignal.timeout(90_000)]);
  process.on("SIGINT", abort);
  let close: (() => Promise<void>) | undefined;
  const terminal = { stdout: (text: string) => console.log(text), stderr: (text: string) => console.error(text), width: process.stdout.columns, offline };
  try {
    if (offline) {
      const { runAppleBuybacks } = await import("./apple-buyback-run.ts");
      const { appleOfflineTransport } = await import("./apple-buyback-fixture.ts");
      const { APPLE_TOOLS, MODEL } = await import("./pi-session.ts");
      const { offlineModelResponse } = await import("./offline-fixture.ts");
      let turn = 0;
      return await runAppleBuybacks(appleOfflineTransport(), "offline-placeholder", signal, terminal,
        async () => offlineModelResponse(MODEL, turn + 1, APPLE_TOOLS[turn++]));
    }
    let file: NodeJS.ProcessEnv = {};
    try { file = parseEnv(await readFile(new URL("../.env", import.meta.url), "utf8")); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        terminal.stderr("Could not load financial-agent/.env.");
        return 1;
      }
    }
    const config = readConfig(process.env, file);
    if (!config) {
      terminal.stderr("Set INVINITE_DATA_API_KEY and ANTHROPIC_API_KEY in financial-agent/.env or the environment before running live.");
      return 1;
    }
    const { connectData } = await import("./data-transport.ts");
    const run = demo === "nvidia" ? (await import("./nvidia-run.ts")).runNvidia
      : demo === "microsoft" ? (await import("./microsoft-run.ts")).runMicrosoft
      : (await import("./apple-buyback-run.ts")).runAppleBuybacks;
    const transport = await connectData(config.data, signal);
    close = transport.close;
    return await run(transport, config.model, signal, terminal);
  } catch (error) {
    const target = demo === "nvidia" ? "Could not verify compensation" : demo === "microsoft" ? "Could not verify Microsoft operating income" : "Apple buyback evidence incomplete";
    terminal.stderr(`${target}: ${safeFailure(error, signal).message}`);
    return interrupt.signal.aborted ? 130 : 1;
  } finally {
    await close?.().catch(() => undefined);
    process.off("SIGINT", abort);
  }
}

if (import.meta.main) process.exitCode = await main();
