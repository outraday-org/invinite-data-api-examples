import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore, createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai';
import type { BoundContext } from '../src/runner.ts';
import { PI_ROUTE, type RouteInspection, type CapabilityEvidence } from '../src/model-route.ts';
import { REQUIRED_CONTROLS } from '../src/tools/process-supervisor.ts';
import { policyFixture } from '../src/policy-fixture.ts';
import { digest } from '../src/policy.ts';
import type { ResearchRequest, ResearchResult } from '../src/contracts.ts';
/** Source-validated Anthropic Messages SSE fixture; the real SDK adapter parses it. ZERO network/auth calls. */
export function syntheticResponses(text: string, model: string | null = PI_ROUTE.model) {
  const events = [
    ['message_start', { type: 'message_start', message: { id: 'msg_synthetic', type: 'message', role: 'assistant', ...(model ? { model } : {}), content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
    ['message_stop', { type: 'message_stop' }],
  ] as const;
  return new Response(events.map(([name, payload]) => `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}
export const hash = 'a'.repeat(64);
export const isolation = { verify: async () => ({ enforced: REQUIRED_CONTROLS, expiresAt: Date.now() + 60000, release: hash }) };
export const inspection = (): RouteInspection => ({ route: PI_ROUTE, catalog: [{ provider: 'anthropic', id: PI_ROUTE.model, api: PI_ROUTE.api, input: ['text', 'image'] }], consent: { route: PI_ROUTE, termsAccepted: true, subscriptionConfirmed: true, extraSpendEnabled: false }, credentials: { source: 'api_key', provider: 'anthropic', runtimeOverride: false, modelConfigKey: false, environmentKeyNames: [] }, authHome: { persistent: true, outsideSource: true, directoryMode: 0o700, fileMode: 0o600, symlink: false }, settings: { fallbacks: [], accountRotation: false, extraCredits: false, auxiliaryRoutes: [], paidReviewer: false, unknownSettings: false } });
export async function runnerFixture() {
  if (!process.env.TEST_TMP_ROOT) throw new Error('TEST_TMP_ROOT required');
  const root = await mkdtemp(join(process.env.TEST_TMP_ROOT, 'pi-fixture-'));
  const policy = policyFixture(); policy.effectiveAt = new Date(Date.now() - 86400000).toISOString(); policy.expiresAt = new Date(Date.now() + 86400000).toISOString();
  const request: ResearchRequest = { schemaVersion: 1, kind: 'request', jobId: 'synthetic-pi-job', identity: { entityKey: 'us_stock:SYNTHETIC', assetType: 'us_stock', symbol: 'SYNTHETIC', exchange: 'XNYS' }, cutoffAt: new Date(Date.now() - 1000).toISOString(), requestedAt: new Date(Date.now() - 500).toISOString(), deadlineAt: new Date(Date.now() + 60000).toISOString(), versions: { policy: digest(policy), tools: hash, basisThesis: 'synthetic-basis' }, question: 'Synthetic missing-evidence research only.', snapshot: { id: 'synthetic-snapshot', sha256: hash }, postContext: [] };
  const snapshotData = { synthetic: true, status: 'unavailable', reason: 'fixture-only' }; request.snapshot.sha256 = digest(snapshotData);
  const context = async (incoming: ResearchRequest): Promise<BoundContext> => ({ basisVersion: incoming.versions.basisThesis, company: { request: { entity: incoming.identity.entityKey, basis: null, cutoff: incoming.cutoffAt, watermark: 0, after: 0, maxBytes: 48000, maxEvents: 100, maxSources: 32 }, activeThesis: null, sections: [], omittedRefs: [], next: null, omitted: 0, replayability: 'provenance-only' }, snapshot: { reference: incoming.snapshot, data: snapshotData }, posts: [], provenance: { sources: [], manifests: [] } });
  const result = (): ResearchResult => { const now = new Date().toISOString(); return { schemaVersion: 1, kind: 'result', jobId: request.jobId, requestDigest: digest(request), completedAt: now, decisionAt: now, sources: [], claims: [], interpretations: [], thesisCandidates: [], proposedChanges: [], coverage: [{ topic: 'visual-analysis', status: 'unavailable', code: 'numeric_only' }, { topic: 'synthetic', status: 'unavailable', code: 'missing_evidence' }], numericAnalysis: [], artifacts: [] }; };
  const credentials = new InMemoryCredentialStore();
  await credentials.modify('anthropic', async () => ({ type: 'api_key', key: 'synthetic-only' }));
  const runtime = await ModelRuntime.create({ credentials, modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
  const skillHash = createHash('sha256').update(await readFile(new URL('../skills/portfolio-research/SKILL.md', import.meta.url))).digest('hex');
  const seen: unknown[] = []; const checkpoints: unknown[] = []; let inspections = 0;
  let text = () => JSON.stringify(result()); let echo: string | null = PI_ROUTE.model; let toolLoop = false; let researchTurn = false;
  runtime.streamSimple = (_model, context, options) => {
    seen.push(context);
    const stream = createAssistantMessageEventStream();
    const researchCall = researchTurn && seen.length === 1;
    const message: AssistantMessage = { role: 'assistant', content: toolLoop ? [{ type: 'toolCall', id: `synthetic-${seen.length}`, name: 'bash', arguments: { command: 'not-executed' } }] : researchCall ? [{ type: 'toolCall', id: 'synthetic-financial-read', name: 'get_financials', arguments: { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' } }] : [{ type: 'text', text: text() }], api: 'anthropic-messages', provider: 'anthropic', model: PI_ROUTE.model, stopReason: toolLoop || researchCall ? 'toolUse' : 'stop', timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
    void Promise.resolve().then(async () => { try { if (echo) await options?.onProviderStreamEvent?.({ type: 'message_start', message: { model: echo } }, _model); stream.push({ type: 'start', partial: { ...message, content: [] } }); stream.push({ type: 'done', reason: toolLoop || researchCall ? 'toolUse' : 'stop', message }); } catch { stream.push({ type: 'error', reason: 'error', error: { ...message, stopReason: 'error', errorMessage: 'synthetic failure' } }); } });
    return stream;
  };
  const capabilities: CapabilityEvidence = { tools: 'passed', image: 'unchecked' };
  const host = { context, pi: { release: hash, runtime, inspect: async () => { inspections += 1; return inspection(); }, identityWitness: 'matched' as const, capabilities, supervisor: isolation, cwd: root, agentDir: root }, tools: { research: { call: async () => { throw new Error('no provider in fixture'); } }, provenance: async () => { throw new Error('no evidence in fixture'); } }, policy, approvedPolicy: async () => true, skillHash, toolsHash: hash, checkpoint: { begin: async () => ({ status: 'started' as const }), complete: async (...args: unknown[]) => { checkpoints.push(args); }, incomplete: async (...args: unknown[]) => { checkpoints.push(args); } }, commit: async () => undefined, signal: new AbortController().signal };
  return { root, request, result, host, seen, checkpoints, inspections: () => inspections, setText: (next: () => string) => { text = next; }, setResearchTurn: () => { researchTurn = true; }, setToolLoop: () => { toolLoop = true; }, setEcho: (next: string | null) => { echo = next; }, cleanup: () => rm(root, { recursive: true, force: true }) };
}
