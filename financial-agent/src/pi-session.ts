import {
  createAgentSession, createExtensionRuntime, defineTool, ModelRuntime, SessionManager, SettingsManager,
  type ResourceLoader,
} from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import Type from "typebox";
import { Failure, filingWorkflow, httpFailure, safeFailure, type FilingTransport } from "./filing-evidence.ts";
import { microsoftWorkflow } from "./microsoft-evidence.ts";
import { appleBuybackWorkflow } from "./apple-buyback-evidence.ts";

export const MODEL = "claude-opus-5-5";
export const QUESTION = "What did NVIDIA report as FY2026 total compensation for Jensen Huang, Colette Kress and Ajay Puri?";
export const TOOL_NAMES = ["find_nvidia_filing", "open_nvidia_table"] as const;

export const MICROSOFT_QUESTION = "Did Microsoft’s Intelligent Cloud operating income fall 10% or rise 18%?";
export const MICROSOFT_TOOLS = ["find_microsoft_reports", "open_microsoft_tables"] as const;

export const APPLE_QUESTION = "Did Apple spend $100 billion on buybacks, or did its board only authorize that amount?";
export const APPLE_TOOLS = ["find_apple_buyback_sources", "open_apple_buyback_passages"] as const;

function emptyResources(systemPrompt: string): ResourceLoader {
  const runtime = createExtensionRuntime();
  return {
    getExtensions: () => ({ extensions: [], errors: [], runtime }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => systemPrompt,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
}

type Tool = { name: string; label: string; description: string; execute(signal?: AbortSignal): Promise<void>; result: string };
async function makeHarness<W>(workflow: W, tools: Tool[], systemPrompt: string, key: string, runSignal: AbortSignal, fetcher: typeof fetch) {
  runSignal.throwIfAborted();
  const credentials = new InMemoryCredentialStore();
  await credentials.modify("anthropic", async () => ({ type: "api_key", key }));
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  const model = modelRuntime.getModel("anthropic", MODEL);
  if (!model) throw new Failure("transport");
  const names = tools.map(tool => tool.name);
  const customTools = tools.map(tool => defineTool({
    name: tool.name, label: tool.label, description: tool.description,
    parameters: Type.Object({}, { additionalProperties: false }),
    async execute(_id, _params, signal) {
      await tool.execute(signal);
      return { content: [{ type: "text" as const, text: tool.result }], details: undefined };
    },
  }));
  const { session } = await createAgentSession({
    modelRuntime, model, thinkingLevel: "medium",
    customTools, tools: names, resourceLoader: emptyResources(systemPrompt),
    settingsManager: SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" }),
    sessionManager: SessionManager.inMemory(),
  });
  let requests = 0;
  let providerFailure: Failure | undefined;
  // Use Pi's Anthropic adapter (which uses the official Messages SDK), with a
  // hard limit on actual HTTP attempts, independent of Pi or SDK retry policy.
  session.agent.streamFunction = (selected, context, options) => modelRuntime.streamSimple(selected, context, {
    ...options, apiKey: key, maxRetries: 0, timeoutMs: 30_000, maxTokens: 2_048, disableContinuation: true,
    signal: AbortSignal.any([runSignal, ...(options?.signal ? [options.signal] : [])]),
    onPayload(payload) {
      if (!payload || typeof payload !== "object") throw new Failure("transport");
      const params = payload as Record<string, unknown>;
      const betas = Array.isArray(params.betas) ? params.betas : [];
      const tools = Array.isArray(params.tools) ? params.tools.filter(tool => names.includes(tool?.name)) : [];
      return { ...params, tools, fallbacks: "default", betas: [...new Set([...betas, "server-side-fallback-2026-07-01"])] };
    },
    async fetch(input, init) {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.origin !== "https://api.anthropic.com" || url.pathname !== "/v1/messages" || requests >= 3) {
        throw (providerFailure = new Failure("refused"));
      }
      requests++;
      const response = await fetcher(input, { ...init, redirect: "error" });
      if (!response.ok) providerFailure = httpFailure(response.status);
      return response;
    },
  });
  return { session, workflow, get providerFailure() { return providerFailure; } };
}

export function makeSession(transport: FilingTransport, key: string, signal: AbortSignal, fetcher = globalThis.fetch) {
  const workflow = filingWorkflow(transport, signal);
  return makeHarness(workflow, [
    { name: TOOL_NAMES[0], label: "Find the filing", description: "Find the pinned NVIDIA proxy.", execute: workflow.search, result: "Pinned filing found. Open its table next." },
    { name: TOOL_NAMES[1], label: "Open the table", description: "Open the exact compensation table after a successful find.", execute: workflow.read, result: "The table was handed to the app for validation. Stop." },
  ], "This is a fixed NVIDIA filing workflow. Call find_nvidia_filing by itself, then open_nvidia_table by itself only after the filing was found. Then stop. The application validates and displays the table; do not generate amounts or cite anything yourself.", key, signal, fetcher);
}

export function collectEvidence(transport: FilingTransport, key: string, signal: AbortSignal,
  onStep: (tool: typeof TOOL_NAMES[number]) => void, fetchModel = globalThis.fetch) {
  return collect(makeSession(transport, key, signal, fetchModel), QUESTION, TOOL_NAMES, signal, onStep);
}

export function collectMicrosoftEvidence(transport: Pick<FilingTransport, "call">, key: string, signal: AbortSignal,
  onStep: (tool: typeof MICROSOFT_TOOLS[number]) => void, fetchModel = globalThis.fetch) {
  const workflow = microsoftWorkflow(transport, signal);
  const harness = makeHarness(workflow, [
    { name: MICROSOFT_TOOLS[0], label: "Find both filings", description: "Find the two pinned Microsoft annual reports.", execute: workflow.search, result: "Both filings located. Open their tables next." },
    { name: MICROSOFT_TOOLS[1], label: "Open both tables", description: "Open the exact tables and recast disclosure after both reports were found.", execute: workflow.read, result: "The app has the verified evidence. Stop." },
  ], "Use find_microsoft_reports by itself, then open_microsoft_tables by itself only after both reports were found. Then stop. The application validates, calculates and displays the answer. Do not generate amounts or citations.", key, signal, fetchModel);
  return collect(harness, MICROSOFT_QUESTION, MICROSOFT_TOOLS, signal, onStep);
}

export function collectAppleBuybackEvidence(transport: Pick<FilingTransport, "call">, key: string, signal: AbortSignal,
  onStep: (tool: typeof APPLE_TOOLS[number]) => void, fetchModel = globalThis.fetch) {
  const workflow = appleBuybackWorkflow(transport, signal);
  const harness = makeHarness(workflow, [
    { name: APPLE_TOOLS[0], label: "Find both sources", description: "Find the pinned Apple 8-K exhibit and 10-Q passages.", execute: workflow.search, result: "Both passages located. Open them next." },
    { name: APPLE_TOOLS[1], label: "Open both passages", description: "Open the exact exhibit and Note 7 passages after a successful find.", execute: workflow.read, result: "The app has the verified evidence. Stop." },
  ], "Use find_apple_buyback_sources by itself, then open_apple_buyback_passages by itself only after both sources were found. Then stop. The application validates and displays the authorization and actual repurchases. Do not generate amounts or citations.", key, signal, fetchModel);
  return collect(harness, APPLE_QUESTION, APPLE_TOOLS, signal, onStep);
}

async function collect<E, N extends string>(pendingHarness: Promise<{
  session: Awaited<ReturnType<typeof makeHarness>>["session"];
  workflow: { readonly failure: Failure | undefined; readonly evidence: E | undefined };
  readonly providerFailure: Failure | undefined;
}>, question: string, names: readonly N[], signal: AbortSignal, onStep: (tool: N) => void) {
  const harness = await pendingHarness;
  const { session, workflow } = harness;
  const seen = new Set<string>();
  const unsubscribe = session.subscribe(event => {
    if (event.type !== "tool_execution_start") return;
    const tool = names.find(name => name === event.toolName);
    if (tool && !seen.has(tool)) { seen.add(tool); onStep(tool); }
  });
  const abort = () => { void session.abort().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    await session.prompt(question);
    signal.throwIfAborted();
    if (workflow.failure) throw workflow.failure;
    if (harness.providerFailure) throw harness.providerFailure;
    const last = session.agent.state.messages.findLast(message => message.role === "assistant");
    if (last?.role !== "assistant" || last.stopReason !== "stop") throw new Failure("refused");
    if (!workflow.evidence) throw new Failure("missingEvidence");
    return workflow.evidence;
  } catch (error) {
    throw safeFailure(error, signal);
  } finally {
    signal.removeEventListener("abort", abort);
    unsubscribe();
    session.dispose();
  }
}
