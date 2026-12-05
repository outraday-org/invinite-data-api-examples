import {
  createAgentSession, createExtensionRuntime, defineTool, ModelRuntime, SessionManager, SettingsManager,
  type ResourceLoader,
} from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import Type from "typebox";
import { Failure, filingWorkflow, httpFailure, safeFailure, type FilingTransport } from "./filing-evidence.ts";

export const MODEL = "claude-opus-5-5";
export const QUESTION = "What did NVIDIA report as FY2026 total compensation for Jensen Huang, Colette Kress and Ajay Puri?";
export const TOOL_NAMES = ["find_nvidia_filing", "open_nvidia_table"] as const;

function emptyResources(): ResourceLoader {
  const runtime = createExtensionRuntime();
  return {
    getExtensions: () => ({ extensions: [], errors: [], runtime }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => "This is a fixed NVIDIA filing workflow. Call find_nvidia_filing by itself, then open_nvidia_table by itself only after the filing was found. Then stop. The application validates and displays the table; do not generate amounts or cite anything yourself.",
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
}

export async function makeSession(transport: FilingTransport, key: string, runSignal: AbortSignal, fetcher = globalThis.fetch) {
  runSignal.throwIfAborted();
  const credentials = new InMemoryCredentialStore();
  await credentials.modify("anthropic", async () => ({ type: "api_key", key }));
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  const model = modelRuntime.getModel("anthropic", MODEL);
  if (!model) throw new Failure("transport");
  const workflow = filingWorkflow(transport, runSignal);
  const customTools = [
    { name: TOOL_NAMES[0], label: "Find the filing", description: "Find the pinned NVIDIA proxy.", execute: workflow.search, result: "Pinned filing found. Open its table next." },
    { name: TOOL_NAMES[1], label: "Open the table", description: "Open the exact compensation table after a successful find.", execute: workflow.read, result: "The table was handed to the app for validation. Stop." },
  ].map(tool => defineTool({
    name: tool.name, label: tool.label, description: tool.description,
    parameters: Type.Object({}, { additionalProperties: false }),
    async execute(_id, _params, signal) {
      await tool.execute(signal);
      return { content: [{ type: "text" as const, text: tool.result }], details: undefined };
    },
  }));
  const { session } = await createAgentSession({
    modelRuntime, model, thinkingLevel: "medium",
    customTools, tools: [...TOOL_NAMES], resourceLoader: emptyResources(),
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
      const tools = Array.isArray(params.tools) ? params.tools.filter(tool => TOOL_NAMES.includes(tool?.name)) : [];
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

export async function collectEvidence(transport: FilingTransport, key: string, signal: AbortSignal,
  onStep: (tool: typeof TOOL_NAMES[number]) => void, fetchModel = globalThis.fetch) {
  const harness = await makeSession(transport, key, signal, fetchModel);
  const { session, workflow } = harness;
  const seen = new Set<string>();
  const unsubscribe = session.subscribe(event => {
    if (event.type !== "tool_execution_start") return;
    const tool = TOOL_NAMES.find(name => name === event.toolName);
    if (tool && !seen.has(tool)) { seen.add(tool); onStep(tool); }
  });
  const abort = () => { void session.abort().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    await session.prompt(QUESTION);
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
