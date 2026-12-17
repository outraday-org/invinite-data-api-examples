import test from 'node:test';
import assert from 'node:assert/strict';
import { contentDigest, assertCurrent, compareNumeric, requireRights, safeSourceUrl, validateVintage, type NumericEvidence, type Rights, type Vintage } from './provenance.ts';
import { digest } from '../policy.ts';
const time = '2026-01-02T00:00:00.000Z';
test('large private datasets hash incrementally beyond the policy envelope cap with the same canonical ordering', () => {
  assert.equal(contentDigest({ z: [1, 2], a: true }), digest({ a: true, z: [1, 2] }));
  assert.match(contentDigest(Array.from({ length: 1000 }, (_unused, index) => ({ day: index, text: 'synthetic'.repeat(50) }))), /^[a-f0-9]{64}$/u);
});
const vintage: Vintage = { publishedAt: null, publicationPrecision: 'unknown', pipelineAvailableAt: null, pipelinePublishedAt: null, receivedAt: time, observedAt: time, readAt: time, revision: '1', contentHash: 'a'.repeat(64) };
const fact: NumericEvidence = { issuer: '0000000001', listing: null, period: '2025 annual', unit: 'USD', currency: 'USD', value: 5, classification: 'reported', accession: '0000000001-26-000001', locator: 'b00001', lineage: [], vintage };
test('unknown source availability remains unknown; future observations cannot reconstruct older vintages', () => {
  assert.doesNotThrow(() => validateVintage(vintage, time));
  assert.throws(() => validateVintage(vintage, '2026-01-01T00:00:00.000Z'), { code: 'source_not_known_at_cutoff' });
  assert.throws(() => validateVintage({ ...vintage, publicationPrecision: 'instant' }, time), { code: 'vintage_invalid' });
});
test('revised and withdrawn evidence invalidate reuse independently', () => {
  assert.throws(() => assertCurrent(vintage, { ...vintage, revision: '2' }, true), { code: 'source_revised' });
  assert.throws(() => assertCurrent(vintage, null, false), { code: 'source_withdrawn' });
});
test('fiscal period, unit, currency and reported/calculated classifications never silently mix', () => {
  assert.equal(compareNumeric(fact, { ...fact, value: 3 }), 2);
  assert.throws(() => compareNumeric({ ...fact, value: Number.NaN }, fact), { code: 'financial_value_invalid' });
  assert.throws(() => compareNumeric({ ...fact, classification: 'consensus' }, { ...fact, classification: 'consensus' }), { code: 'financial_lineage_invalid' });
  assert.throws(() => compareNumeric({ ...fact, classification: 'calculated' }, { ...fact, classification: 'calculated' }), { code: 'financial_lineage_invalid' });
  for (const patch of [{ period: '2025 quarterly' }, { unit: 'USD millions' }, { currency: 'EUR' }, { classification: 'calculated' as const }]) assert.throws(() => compareNumeric(fact, { ...fact, ...patch }), { code: 'financial_basis_mismatch' });
});
test('private fetch rights do not imply either platform or image rights; expired retention refuses', () => {
  const rights: Rights = { provider: 'massive', reference: 'synthetic-entitlement', privateCompute: true, privateCache: true, retainUntil: '2027-01-01T00:00:00.000Z', derivedText: { x: true, bluesky: false }, image: { x: false, bluesky: false } };
  requireRights(rights, 'massive', time, 'x');
  assert.throws(() => requireRights(rights, 'massive', time, 'bluesky'), { code: 'rights_required' });
  assert.throws(() => requireRights(rights, 'massive', time, 'x', 'image'), { code: 'rights_required' });
  assert.throws(() => requireRights(rights, 'massive', '2028-01-01T00:00:00.000Z'), { code: 'rights_required' });
});
test('packet source URLs exclude auth, query strings, local hosts and filesystem paths', () => {
  assert.equal(safeSourceUrl('https://example.test/filing'), 'https://example.test/filing');
  for (const value of ['file:///private/file', 'https://user:secret@example.test/doc', 'https://example.test/doc?token=secret', 'http://example.test', 'https://127.0.0.1/doc']) assert.throws(() => safeSourceUrl(value), { code: 'source_url' });
});
