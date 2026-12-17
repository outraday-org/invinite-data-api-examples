import { privateDirectory } from './tools/private-directory.ts';
import { createHash } from 'node:crypto';
import { createAgentSession, SettingsManager, SessionManager, type ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { ImageContent } from '@earendil-works/pi-ai';
import { isDeepStrictEqual } from 'node:util';
import { ModelRouteRefusal, assertSubscriptionRoute, assertLiveEvidence, createProviderIdentityObserver, PI_ROUTE, PI_ENDPOINT, sanitizeModelFailure, type RouteInspection, type CapabilityEvidence, type Witness } from './model-route.ts';
import { withinSignal } from '@invinite-examples/research-data/budget';
import { JOB_LIMITS, restrictedResources, type domainTools, type loadMethodology } from './native-extension.ts';
import { requireIsolation, RunnerRefusal, type Isolation } from './tools/process-supervisor.ts';
export type PiHost = { release: string; runtime: ModelRuntime; inspect: () => Promise<RouteInspection>; capabilities: CapabilityEvidence; identityWitness: Witness; supervisor: Isolation; cwd: string; agentDir: string; fetcher?: typeof fetch };
export function subscriptionFetch(parent: AbortSignal, failed: (error: Error) => void, fetcher = globalThis.fetch): typeof fetch {
  return async (input, init) => {
    try {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.origin + url.pathname !== PI_ENDPOINT || (url.search !== '' && url.search !== '?beta=true')) throw new ModelRouteRefusal('route_unsupported');
      const signal = AbortSignal.any([parent, ...(init?.signal ? [init.signal] : [])]);
      const response = await withinSignal(fetcher(input, { ...init, signal, redirect: 'error' }), signal);
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new ModelRouteRefusal(response.status === 429 ? 'quota_exhausted' : response.status === 401 ? 'login_expired' : response.status === 403 ? 'permission_refused' : 'provider_failed');
      }
      let bytes = 0;
      const body = response.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, controller) { bytes += chunk.byteLength; if (bytes > 2 * 1024 * 1024) { const failure = new RunnerRefusal('provider_bytes'); failed(failure); throw failure; } controller.enqueue(chunk); } }));
      return new Response(body, { status: response.status, headers: response.headers });
    } catch (error) { const safe = error instanceof RunnerRefusal ? error : sanitizeModelFailure(error); failed(safe); throw safe; }
  };
}
export const SESSION_SETTINGS = { compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: 'off' as const, images: { autoResize: false } };
/** Source-supported Pi SDK, no custom model loop and no ambient resource loader. */
export async function makePiSession(host: PiHost, domain: ReturnType<typeof domainTools>, methodology: Awaited<ReturnType<typeof loadMethodology>>, system: string, signal: AbortSignal) {
  await requireIsolation(host.supervisor, 'pi', signal, host.release);
  await privateDirectory(host.cwd); await privateDirectory(host.agentDir);
  assertSubscriptionRoute(await host.inspect());
  assertLiveEvidence(host.identityWitness, host.capabilities, { tools: true, image: false });
  const model = host.runtime.getModel(PI_ROUTE.provider, PI_ROUTE.model);
  if (!model || model.api !== PI_ROUTE.api) throw new RunnerRefusal('model_unavailable');
  const blockedRuntimeMethods = new Set(['stream', 'complete', 'streamSimple', 'completeSimple', 'streamDeferred', 'fetchDeferred', 'cancelDeferred', 'generateImages', 'classify', 'login', 'logout', 'setRuntimeApiKey', 'removeRuntimeApiKey', 'registerProvider', 'unregisterProvider', 'registerNativeProvider', 'registerVirtualModel', 'unregisterVirtualModel', 'refresh']);
  // Native TUI branch summaries/manual compact/auth controls are separate host
  // roads. The SDK/UI gets a read-only facade; ONLY the gated stream below holds
  // the actual inference capability. Never mutate a shared ModelRuntime in place.
  const exposedRuntime = new Proxy(host.runtime, {
    get(target, property) {
      if (typeof property === 'string' && blockedRuntimeMethods.has(property)) return () => { throw new RunnerRefusal('auxiliary_model_refused'); };
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set() { throw new RunnerRefusal('runtime_drift'); },
  });
  const settingsManager = SettingsManager.inMemory(SESSION_SETTINGS);
  const resourceLoader = restrictedResources(methodology, system);
  const sessionManager = SessionManager.inMemory(host.cwd);
  const { session, modelFallbackMessage } = await createAgentSession({ cwd: host.cwd, agentDir: host.agentDir, modelRuntime: exposedRuntime, model, scopedModels: [{ model, thinkingLevel: 'medium' }], thinkingLevel: 'medium', tools: domain.names, customTools: domain.tools, resourceLoader, settingsManager, sessionManager });
  if (modelFallbackMessage || !isDeepStrictEqual(session.getActiveToolNames().sort(), [...domain.names].sort())) { session.dispose(); throw new RunnerRefusal('tool_roster'); }
  // Native TUI !/!! is an independent host API, not a model tool. Close it too.
  session.executeBash = async () => { throw new RunnerRefusal('shell_refused'); };
  const observer = createProviderIdentityObserver(); let turns = 0; let terminal: Error | undefined; let closed = false; let maxContextBytes = 0; let expectedImages: string[] = []; let deliveredImages: string[] = [];
  const expectImages = (images: ImageContent[]) => { if (images.length > 1) throw new RunnerRefusal('image_count'); expectedImages = images.map(part => createHash('sha256').update(Buffer.from(part.data, 'base64')).digest('hex')); };
  session.agent.streamFunction = async (selected, context, options) => {
    try {
      if (closed) throw new RunnerRefusal('job_closed');
      if (domain.failure()) throw domain.failure();
      const contextBytes = Buffer.byteLength(JSON.stringify(context.messages)); maxContextBytes = Math.max(maxContextBytes, contextBytes);
      if (contextBytes > JOB_LIMITS.contextBytes) throw new RunnerRefusal('context_bytes');
      signal.throwIfAborted();
      turns += 1; if (turns > JOB_LIMITS.turns) throw new RunnerRefusal('turn_budget');
      await requireIsolation(host.supervisor, 'pi', signal, host.release);
      // Reinspect resolved credential TYPE/effective settings for EVERY model turn.
      const inspection = await host.inspect(); assertSubscriptionRoute(inspection);
      const declaredTools = new Set<string>();
      for (const message of context.messages) if (message.role === 'system') {
        for (const added of message.toolsAdded ?? []) declaredTools.add(added.name);
        for (const removed of message.toolsRemoved ?? []) declaredTools.delete(removed.name);
      }
      if (!isDeepStrictEqual([...declaredTools].sort(), [...domain.names].sort())) throw new RunnerRefusal('tool_roster');
      if (selected.provider !== PI_ROUTE.provider || selected.id !== PI_ROUTE.model || selected.api !== PI_ROUTE.api || !isDeepStrictEqual(session.getActiveToolNames().sort(), [...domain.names].sort()) || !isDeepStrictEqual(settingsManager.getSettings(), SESSION_SETTINGS) || host.runtime.getRegisteredProviderIds().length || (await host.runtime.checkAuth(PI_ROUTE.provider, { signal }))?.type !== 'api_key') throw new RunnerRefusal('runtime_drift');
      const actualImages = context.messages.flatMap(message => Array.isArray(message.content) ? message.content.flatMap(part => part.type === 'image' ? [createHash('sha256').update(Buffer.from(part.data, 'base64')).digest('hex')] : []) : []);
      if (!isDeepStrictEqual(actualImages, expectedImages)) throw new RunnerRefusal('image_delivery_mismatch');
      deliveredImages = actualImages;
      return host.runtime.streamSimple(model, context, { ...options, apiKey: undefined, env: undefined, fetch: subscriptionFetch(signal, failure => { terminal = failure; }, host.fetcher), signal: AbortSignal.any([signal, ...(options?.signal ? [options.signal] : [])]), maxRetries: 0, timeoutMs: JOB_LIMITS.wallMs, maxTokens: JOB_LIMITS.outputTokens, disableContinuation: true, onProviderStreamEvent: observer.observe });
    } catch (error) { terminal = error instanceof RunnerRefusal ? error : sanitizeModelFailure(error); throw terminal; }
  };
  const abort = () => { void session.abort().catch(() => undefined); };
  signal.addEventListener('abort', abort, { once: true });
  const finalText = () => {
    if (terminal) throw terminal;
    if (domain.failure()) throw domain.failure();
    signal.throwIfAborted();
    assertLiveEvidence(observer.witness(), host.capabilities, { tools: true, image: false });
    const message = session.agent.state.messages.findLast(entry => entry.role === 'assistant');
    if (message?.role !== 'assistant' || message.stopReason !== 'stop') throw new RunnerRefusal('model_incomplete');
    return message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('');
  };
  return { session, services: { cwd: host.cwd, agentDir: host.agentDir, modelRuntime: exposedRuntime, settingsManager, resourceLoader, diagnostics: [] },
    async ask(prompt: string, images: ImageContent[]) { if (images.length && (!model.input.includes('image') || host.capabilities.image !== 'passed')) throw new RunnerRefusal('vision_blocked'); expectImages(images); await session.prompt(prompt, { images, expandPromptTemplates: false }); return finalText(); },
    expectImages,
    finalText, witness: () => ({ providerEcho: observer.witness() === 'matched' ? observer.echo() : null, toolNames: session.getActiveToolNames(), deliveredImages, servedModel: observer.witness(), turns, maxContextBytes, toolCapability: host.capabilities.tools, imageCapability: host.capabilities.image, usage: null }),
    async close() {
      closed = true; signal.removeEventListener('abort', abort);
      const cleanupSignal = AbortSignal.timeout(2000);
      try {
        if (signal.aborted) await withinSignal(session.abort(), cleanupSignal);
        session.dispose();
        await withinSignal(host.runtime.settleCredentialWrites(), cleanupSignal);
      } catch {
        session.dispose();
        throw signal.aborted || cleanupSignal.aborted ? new RunnerRefusal('cleanup_unknown') : new ModelRouteRefusal('refresh_failed');
      }
    },
  };
}
export type PiSession = Awaited<ReturnType<typeof makePiSession>>;
export type SessionExecutor = (session: PiSession, prompt: string, images: ImageContent[]) => Promise<string>;
export const headless: SessionExecutor = (session, prompt, images) => session.ask(prompt, images);
