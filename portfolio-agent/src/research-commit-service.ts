import { MEMORY_LIMITS } from './memory/records.ts';
import { companyContext } from './memory/company-context.ts';
import type { BoundContext } from './runner.ts';
import { commitResearch } from './memory/commit.ts';
import type { ResearchStore } from './memory/store.ts';
import type { Policy } from './policy.ts';
import { digest } from './policy.ts';
import { lifecycleRefs, mergeLifecycleSets } from './memory/lifecycle.ts';
import type { ResearchRequest, ResearchResult } from './contracts.ts';
import { RunnerRefusal } from './tools/process-supervisor.ts';
/** Bounded read closure; no store/path is handed to the model or marketing. */
export function researchContextService(store: ResearchStore, scope: { entity: string; packetVersion: string; head: string | null; watermark: number }, projections: (request: ResearchRequest) => Promise<Pick<BoundContext, 'snapshot' | 'posts' | 'provenance'>>) {
  return async (request: ResearchRequest): Promise<BoundContext> => {
    if (request.identity.entityKey !== scope.entity || request.versions.basisThesis !== scope.packetVersion || request.cutoffAt > new Date().toISOString()) throw new RunnerRefusal('context_binding');
    const company = companyContext(store, { entity: scope.entity, basis: scope.head, cutoff: request.cutoffAt, watermark: scope.watermark, after: 0, maxBytes: MEMORY_LIMITS.contextBytes, maxEvents: MEMORY_LIMITS.page, maxSources: MEMORY_LIMITS.refs });
    const projected = await projections(request);
    return { basisVersion: scope.packetVersion, company, snapshot: projected.snapshot, posts: projected.posts, provenance: projected.provenance };
  };
}
/** Service configuration/mapping comes from authenticated evidence ingestion, not final model prose. */
export function researchCommitService(store: ResearchStore, policy: Policy, basis: { packetVersion: string; head: string | null }, claimEvents: ReadonlyMap<string, string>) {
  return async (request: ResearchRequest, result: ResearchResult) => {
    if (request.versions.basisThesis !== basis.packetVersion || request.versions.policy !== digest(policy) || result.requestDigest !== digest(request) || result.thesisCandidates.length > 1) throw new RunnerRefusal('thesis_binding');
    const candidate = result.thesisCandidates[0];
    if (!candidate) return;
    if (candidate.basisVersion !== basis.packetVersion || candidate.text.length > 2000 || candidate.claimIds.length === 0) throw new RunnerRefusal('thesis_binding');
    const support = candidate.claimIds.map(id => {
      const eventId = claimEvents.get(id);
      const event = eventId ? store.get(eventId) : null;
      if (!eventId || !event || event.entity !== request.identity.entityKey || event.data.kind !== 'claim') throw new RunnerRefusal('thesis_claim_missing');
      const packetClaim = result.claims.find(row => row.id === id);
      if (!packetClaim || packetClaim.sourceIds.length === 0 || packetClaim.sourceIds.some(sourceId => {
        const evidence = result.sources.find(row => row.id === sourceId);
        return !evidence || evidence.availableAt === null || evidence.availableAt > request.cutoffAt;
      })) throw new RunnerRefusal('thesis_availability_unverified');
      return eventId;
    });
    const previous = basis.head ? store.get(basis.head) : null;
    const lifecycle = mergeLifecycleSets(previous?.data.kind === 'thesis' ? previous.data.lifecycle : null, candidate.lifecycle);
    store.assertEvidenceAt(request.identity.entityKey, [...support, ...(lifecycle ? lifecycle.flatMap(lifecycleRefs) : [])], request.cutoffAt);
    commitResearch(store, { id: digest({ jobId: request.jobId, request: result.requestDigest, candidate }), entity: request.identity.entityKey, knownAt: result.decisionAt, decisionAt: result.decisionAt, data: { kind: 'thesis', basis: basis.head, policyDigest: request.versions.policy, title: 'Research thesis candidate', reason: candidate.text, support, counter: [], expectations: [], questions: [], invalidations: [], catalysts: [], lifecycle } }, policy);
  };
}
