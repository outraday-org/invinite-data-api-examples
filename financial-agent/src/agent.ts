import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { parseEnv } from "node:util";
import { connectFilingData } from "@invinite-examples/research-data/transport";
import { safeFailure } from "@invinite-examples/research-data/filing-contract";
import { makeSession, maxQuestionChars } from "./pi-session.ts";

const dataVar = "INVINITE_DATA_API_KEY";
const modelVar = "ANTHROPIC_API_KEY";
type Config = { data: string; model: string };
export function readConfig(env: NodeJS.ProcessEnv, file: NodeJS.ProcessEnv = {}) {
  const data = (env[dataVar] ?? file[dataVar])?.trim();
  const model = (env[modelVar] ?? file[modelVar])?.trim();
  const dataMissing = !data || data === "invd_XXX";
  const modelMissing = !model || model === "sk-ant-XXX";
  return dataMissing || modelMissing
    ? { missing: [...(dataMissing ? [dataVar] : []), ...(modelMissing ? [modelVar] : [])] }
    : { config: { data, model } };
}

export async function runAgent({ input, output, error, config, interrupt, connect = connectFilingData, createSession = makeSession }: {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream & { isTTY?: boolean };
  error: NodeJS.WritableStream;
  config: Config;
  interrupt: AbortController;
  connect?: typeof connectFilingData;
  createSession?: typeof makeSession;
}) {
  const signal = interrupt.signal;
  const lines = createInterface({ input, output, terminal: Boolean(output.isTTY), crlfDelay: Infinity });
  const abort = () => interrupt.abort();
  const closeInput = () => lines.close();
  lines.on("SIGINT", abort);
  signal.addEventListener("abort", closeInput, { once: true });
  const write = (target: NodeJS.WritableStream, text: string) => {
    for (const secret of [config.data, config.model].sort((a, b) => b.length - a.length)) {
      if (secret) text = text.replaceAll(secret, "[redacted]");
    }
    target.write(`${text}\n`);
  };
  let data: Awaited<ReturnType<typeof connectFilingData>> | undefined;
  let session: Awaited<ReturnType<typeof makeSession>> | undefined;
  const prompt = () => { if (output.isTTY) lines.prompt(); };
  try {
    signal.throwIfAborted();
    lines.setPrompt("filing> ");
    prompt();
    for await (const line of lines) {
      signal.throwIfAborted();
      const question = line.trim();
      if (question === "/exit") break;
      if (!question) { prompt(); continue; }
      if (question.length > maxQuestionChars) {
        write(error, `Question is too long (maximum ${maxQuestionChars} characters).`);
        prompt();
        continue;
      }
      if (!session) {
        data = await connect(config.data, signal);
        session = await createSession(data, config.model, signal);
      }
      try {
        write(output, await session.ask(question, signal, activity => write(output, activity)));
      } catch (failure) {
        signal.throwIfAborted();
        write(error, `Research turn: ${safeFailure(failure).message}`);
      }
      prompt();
    }
    return signal.aborted ? 130 : 0;
  } catch (failure) {
    write(error, `${signal.aborted ? "Session" : !data ? "Data MCP" : "Pi setup"}: ${safeFailure(failure, signal).message}`);
    return signal.aborted ? 130 : 1;
  } finally {
    lines.off("SIGINT", abort);
    signal.removeEventListener("abort", closeInput);
    lines.close();
    try { session?.close(); }
    finally { await data?.close().catch(() => undefined); }
  }
}

async function main() {
  let file: NodeJS.ProcessEnv = {};
  try { file = parseEnv(await readFile(new URL("../.env", import.meta.url), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      process.stderr.write("Could not load financial-agent/.env.\n");
      return 1;
    }
  }
  const { config, missing } = readConfig(process.env, file);
  if (!config) {
    process.stderr.write(`Set ${missing?.join(" and ")} in financial-agent/.env or the environment before running npm run agent.\n`);
    return 1;
  }
  const interrupt = new AbortController();
  const abort = () => interrupt.abort();
  process.on("SIGINT", abort);
  try { return await runAgent({ input: process.stdin, output: process.stdout, error: process.stderr, config, interrupt }); }
  finally { process.off("SIGINT", abort); }
}

if (import.meta.main) process.exitCode = await main();
