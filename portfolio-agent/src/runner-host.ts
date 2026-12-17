import type { KeyObject } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { withinSignal } from '@invinite-examples/research-data/budget';
import { digest } from './policy.ts';
import { checkBinding, RESEARCH_WIRE, verifyResearchAnswer, wireEncode, type ResearchBinding, type ResearchCall } from './research-protocol.ts';
import { runResearch, type RunnerHost } from './runner.ts';
import { loadMethodology, JOB_LIMITS } from './native-extension.ts';
import { assertSubscriptionRoute, assertLiveEvidence } from './model-route.ts';
import { requireIsolation, RunnerRefusal } from './tools/process-supervisor.ts';

export type ResearchExchange = (request: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>;
/** Pi-side construction: authenticated fixed Unix IPC exchange is trusted host state.
 * No ResearchStore import/handle, database path, signing key, private voice or socket URL is model input. */
export async function createRemoteRunnerHost(options: {
  binding: ResearchBinding; servicePublicKey: KeyObject; exchange: ResearchExchange;
  dependencies: Omit<RunnerHost, 'context' | 'commit'>;
}): Promise<RunnerHost> {
  const binding = structuredClone(checkBinding(options.binding)); const dependencies = options.dependencies;
  const publicKey = options.servicePublicKey; const channel = options.exchange;
  const signal = AbortSignal.any([dependencies.signal, AbortSignal.timeout(Math.max(1, Math.min(JOB_LIMITS.wallMs, Date.parse(binding.request.deadlineAt) - Date.now())))]);
  await requireIsolation(dependencies.pi.supervisor, 'pi', signal, binding.request.versions.tools);
  if (publicKey.type !== 'public' || publicKey.asymmetricKeyType !== 'ed25519' || dependencies.toolsHash !== binding.request.versions.tools || dependencies.pi.release !== dependencies.toolsHash || digest(dependencies.policy) !== binding.request.versions.policy || dependencies.skillHash !== binding.skillHash || dependencies.tools.lab && dependencies.tools.lab.listingId !== binding.listingId || binding.request.requestedAt > new Date().toISOString() || Date.now() >= Date.parse(binding.request.deadlineAt)) throw new RunnerRefusal('research_host_binding');
  const methodology = await loadMethodology(binding.skillHash);
  if (methodology.packetContractHash !== binding.packetContractHash) throw new RunnerRefusal('research_host_binding');
  assertSubscriptionRoute(await withinSignal(dependencies.pi.inspect(), signal));
  assertLiveEvidence(dependencies.pi.identityWitness, dependencies.pi.capabilities, { tools: true, image: false });
  const exchange = async (call: ResearchCall) => {
    signal.throwIfAborted();
    try {
      await requireIsolation(dependencies.pi.supervisor, 'pi', signal, binding.request.versions.tools);
      if (digest(dependencies.policy) !== binding.request.versions.policy || dependencies.toolsHash !== binding.request.versions.tools) throw new RunnerRefusal('research_host_binding');
      const response = await withinSignal(channel(wireEncode(call), signal), signal);
      signal.throwIfAborted();
      return verifyResearchAnswer(response, call, publicKey);
    } catch (error) { throw signal.aborted ? new RunnerRefusal('deadline_or_cancelled') : error instanceof RunnerRefusal ? error : new RunnerRefusal('research_channel_failed'); }
  };
  return {
    pi: dependencies.pi, tools: dependencies.tools, policy: dependencies.policy,
    approvedPolicy: dependencies.approvedPolicy, skillHash: dependencies.skillHash,
    toolsHash: dependencies.toolsHash, checkpoint: dependencies.checkpoint,
    image: dependencies.image, signal,
    async context(request) {
      if (!isDeepStrictEqual(request, binding.request)) throw new RunnerRefusal('research_scope_mismatch');
      const response = await exchange({ version: RESEARCH_WIRE, operation: 'context', binding, result: null });
      if (!response.projection) throw new RunnerRefusal('research_wire_invalid');
      return { ...response.projection.context, lifecycleReview: { listingId: binding.listingId, projection: response.projection.lifecycle } };
    },
    async commit(request, result) {
      if (!isDeepStrictEqual(request, binding.request)) throw new RunnerRefusal('research_scope_mismatch');
      await exchange({ version: RESEARCH_WIRE, operation: 'commit', binding, result });
    },
  };
}
export async function runRemoteResearch(options: Parameters<typeof createRemoteRunnerHost>[0]) {
  const binding = structuredClone(checkBinding(options.binding));
  const host = await createRemoteRunnerHost({ ...options, binding });
  return runResearch(binding.request, host);
}
