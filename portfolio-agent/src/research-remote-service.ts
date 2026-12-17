import { withinSignal } from '@invinite-examples/research-data/budget';
import type { KeyObject } from 'node:crypto';
import { digest, validatePolicy } from './policy.ts';
import type { Policy } from './policy.ts';
import type { ResearchStore } from './memory/store.ts';
import { currentLifecycle } from './memory/company-context.ts';
import { researchContextService, researchCommitService } from './research-commit-service.ts';
import { checkBinding, checkProjection, decodeResearchCall, RESEARCH_WIRE, signResearchAnswer, type ResearchBinding, type ResearchOperation, type ResearchProjection } from './research-protocol.ts';
import type { BoundContext } from './runner.ts';
import type { ResearchRequest, ResearchResult } from './contracts.ts';
import { RunnerRefusal } from './tools/process-supervisor.ts';

/** Construct ONLY in the canonical research service after kernel-peer/grant authentication.
 * The authorize callback verifies live signed scope/current independent approval; JSON supplies neither.
 * The private signing key/store NEVER cross into the Pi process. */
export function remoteResearchService(options: {
  store: ResearchStore; binding: ResearchBinding; policy: Policy; claimEvents: ReadonlyMap<string, string>; signingKey: KeyObject;
  authorize: (operation: ResearchOperation, binding: ResearchBinding, signal: AbortSignal, result: ResearchResult | null) => Promise<void>;
  projections: (request: ResearchRequest) => Promise<Pick<BoundContext, 'snapshot' | 'posts' | 'provenance'>>;
  now?: () => number;
}) {
  const binding = structuredClone(checkBinding(options.binding)); const now = options.now ?? Date.now;
  const context = researchContextService(options.store, { entity: binding.request.identity.entityKey, packetVersion: binding.request.versions.basisThesis, head: binding.head, watermark: options.store.watermark() }, options.projections);
  const commit = researchCommitService(options.store, options.policy, { packetVersion: binding.request.versions.basisThesis, head: binding.head }, options.claimEvents);
  let busy = false;
  return async (bytes: Uint8Array, callerSignal: AbortSignal): Promise<Uint8Array> => {
    const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(Math.max(1, Math.min(120000, Date.parse(binding.request.deadlineAt) - now())))]);
    if (busy) throw new RunnerRefusal('research_service_busy');
    busy = true;
    try {
      signal.throwIfAborted();
      const call = decodeResearchCall(bytes, binding);
      await withinSignal(options.authorize(call.operation, structuredClone(binding), signal, structuredClone(call.result)), signal);
      signal.throwIfAborted();
      if (now() < Date.parse(binding.request.requestedAt) || now() >= Date.parse(binding.request.deadlineAt) || digest(options.policy) !== binding.request.versions.policy || validatePolicy(options.policy, now()).length) throw new RunnerRefusal('research_scope_expired');
      const expectedHead = call.result?.thesisCandidates[0] ? digest({ jobId: binding.request.jobId, request: call.result.requestDigest, candidate: call.result.thesisCandidates[0] }) : binding.head;
      const actualHead = options.store.head(binding.request.identity.entityKey);
      if (actualHead !== binding.head && !(call.operation === 'commit' && actualHead === expectedHead)) throw new RunnerRefusal('thesis_basis_moved');
      let projection: ResearchProjection | null = null;
      if (call.operation === 'context') {
        const projected = await withinSignal(context(structuredClone(binding.request)), signal);
        projection = checkProjection({ context: projected, lifecycle: currentLifecycle(projected.company, binding.listingId) }, binding);
        if (options.store.head(binding.request.identity.entityKey) !== binding.head) throw new RunnerRefusal('thesis_basis_moved');
      } else {
        if (!call.result) throw new RunnerRefusal('research_wire_invalid');
        // No asynchronous work between final authorization/cancellation fence and canonical SQLite commit.
        await withinSignal(options.authorize('commit', structuredClone(binding), signal, structuredClone(call.result)), signal);
        signal.throwIfAborted();
        if (now() < Date.parse(binding.request.requestedAt) || now() >= Date.parse(binding.request.deadlineAt) || digest(options.policy) !== binding.request.versions.policy || validatePolicy(options.policy, now()).length) throw new RunnerRefusal('research_scope_expired');
        await commit(binding.request, call.result);
      }
      signal.throwIfAborted();
      const timestamp = now(); if (timestamp >= Date.parse(binding.request.deadlineAt)) throw new RunnerRefusal('research_scope_expired');
      return signResearchAnswer({ version: RESEARCH_WIRE, operation: call.operation, bindingHash: digest(binding), resultHash: call.result ? digest(call.result) : null, issuedAt: new Date(timestamp).toISOString(), expiresAt: new Date(Math.min(timestamp + 5000, Date.parse(binding.request.deadlineAt))).toISOString(), projection, head: options.store.head(binding.request.identity.entityKey) }, options.signingKey);
    } catch (error) {
      throw signal.aborted ? new RunnerRefusal('cancelled') : error instanceof RunnerRefusal ? error : new RunnerRefusal('research_service_refused');
    } finally { busy = false; }
  };
}
