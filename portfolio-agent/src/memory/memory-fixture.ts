import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ResearchStore } from './store.ts';
import type { Append } from './store.ts';
import type { Claim, Source, Thesis } from './records.ts';
import { policyFixture } from '../policy-fixture.ts';
import { digest } from '../policy.ts';
export const T1 = '2026-12-15T01:00:00.000Z';
export const T2 = '2026-12-16T01:00:00.000Z';
export const T3 = '2026-12-17T01:00:00.000Z';
export const entity = 'issuer:synthetic';
export const identity = () => ({ researchUid: process.getuid!(), marketingUid: process.getuid!() + 1 });
export function fixture() {
  const root = process.env.TEST_TMP_ROOT; if (!root) throw new Error('TEST_TMP_ROOT_required');
  const folder = mkdtempSync(join(root, 'research-fixture-')); chmodSync(folder, 0o700);
  let now = T3;
  const path = join(folder, 'research.sqlite'); const store = new ResearchStore(path, identity(), undefined, () => now);
  return { store, path, folder, setTime: (next: string) => { now = next; }, cleanup: () => { store.close(); rmSync(folder, { force: true, recursive: true }); } };
}
export const source = (eventId = 'source:one', time = T1, overrides: Partial<Source> = {}): Append & { data: Source } => ({ id: eventId, entity, knownAt: time, decisionAt: time, data: { kind: 'source', issuer: entity, provider: 'synthetic', providerEntityId: 'synthetic:registrant', identityMapping: 'Synthetic provider issuer mapping v1; listing identity is separate', url: 'https://example.invalid/filing', document: 'Synthetic filing', accession: 'synthetic-accession', vintage: eventId, locator: 'page 3 paragraph 2', fiscalPeriod: 'FY2026Q3', publicAt: time, availableAt: time, observedAt: time, provenanceHash: 'a'.repeat(64), supersedes: null, ...overrides } });
export const claim = (eventId = 'claim:one', time = T1, overrides: Partial<Claim> = {}): Append & { data: Claim } => ({ id: eventId, entity, knownAt: time, decisionAt: time, data: { kind: 'claim', category: 'fact', text: 'Synthetic revenue', value: 10, period: 'FY2026Q3', unit: 'million', currency: 'USD', calculation: 'reported', sources: ['source:one'], lineage: [], supersedes: null, reason: 'Synthetic fixture evidence', listing: null, ...overrides } });
export const thesis = (eventId = 'thesis:one', time = T1, overrides: Partial<Thesis> = {}): Append & { data: Thesis } => ({ id: eventId, entity, knownAt: time, decisionAt: time, data: { kind: 'thesis', basis: null, policyDigest: digest(policyFixture()), title: 'Synthetic thesis', reason: 'Synthetic new evidence', support: ['claim:one'], counter: [], expectations: [], questions: [], invalidations: [], catalysts: [], lifecycle: null, ...overrides } });
