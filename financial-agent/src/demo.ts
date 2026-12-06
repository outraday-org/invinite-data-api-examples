import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { safeFailure } from "./filing-evidence.ts";

export const liveOptIn = (args: readonly string[]) => args.length === 1 && args[0] === "--live";
export const readConfig = (env: NodeJS.ProcessEnv, file: NodeJS.ProcessEnv = {}) => {
  const data = (env.INVINITE_DATA_API_KEY ?? file.INVINITE_DATA_API_KEY)?.trim();
  const model = (env.ANTHROPIC_API_KEY ?? file.ANTHROPIC_API_KEY)?.trim();
  return data && data !== "invd_XXX" && model ? { data, model } : undefined;
};

export async function main(demo: "nvidia" | "microsoft" = "nvidia") {
  if (!liveOptIn(process.argv.slice(2))) {
    console.error(`Live calls are off. Opt in with npm run demo:${demo} -- --live (uses data credits and model tokens).`);
    return 1;
  }
  let file: NodeJS.ProcessEnv = {};
  try { file = parseEnv(await readFile(new URL("../.env", import.meta.url), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Could not load financial-agent/.env.");
      return 1;
    }
  }
  const config = readConfig(process.env, file);
  if (!config) {
    console.error("Set INVINITE_DATA_API_KEY and ANTHROPIC_API_KEY in financial-agent/.env or the environment before running live.");
    return 1;
  }
  const interrupt = new AbortController();
  const abort = () => interrupt.abort();
  const signal = AbortSignal.any([interrupt.signal, AbortSignal.timeout(90_000)]);
  process.on("SIGINT", abort);
  let close: (() => Promise<void>) | undefined;
  const terminal = { stdout: (text: string) => console.log(text), stderr: (text: string) => console.error(text), width: process.stdout.columns };
  try {
    const { connectData } = await import("./data-transport.ts");
    const run = demo === "nvidia" ? (await import("./nvidia-run.ts")).runNvidia : (await import("./microsoft-run.ts")).runMicrosoft;
    const transport = await connectData(config.data, signal);
    close = transport.close;
    return await run(transport, config.model, signal, terminal);
  } catch (error) {
    const measure = demo === "nvidia" ? "compensation" : "Microsoft operating income";
    terminal.stderr(`Could not verify ${measure}: ${safeFailure(error, signal).message}`);
    return interrupt.signal.aborted ? 130 : 1;
  } finally {
    await close?.().catch(() => undefined);
    process.off("SIGINT", abort);
  }
}

if (import.meta.main) process.exitCode = await main();
