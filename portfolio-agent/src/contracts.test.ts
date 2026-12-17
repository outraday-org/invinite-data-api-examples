import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACKET_LIMITS, encodePacket, parsePacket, validatePacket } from './contracts.ts';
import type { ResearchRequest, ResearchResult } from './contracts.ts';
const at = '2026-01-01T00:00:00.000Z';
const hash = 'a'.repeat(64);
const request = (): ResearchRequest => ({ schemaVersion: 1, kind: 'request', jobId: 'synthetic-job', identity: { entityKey: 'us_stock:SYNTH', assetType: 'us_stock', symbol: 'SYNTH', exchange: 'XNYS' }, cutoffAt: at, requestedAt: at, deadlineAt: '2026-01-02T00:00:00.000Z', versions: { policy: hash, tools: hash, basisThesis: 'v1' }, question: 'What changed?', snapshot: { id: 'synthetic-snapshot', sha256: hash }, postContext: [] });
const result = (): ResearchResult => ({ schemaVersion: 1, kind: 'result', jobId: 'synthetic-job', requestDigest: hash, completedAt: at, decisionAt: at, sources: [{ id: 's1', reference: { id: 'synthetic-source', sha256: hash }, availableAt: at, retrievedAt: at, observedAt: at }], claims: [{ id: 'c1', text: 'Synthetic claim.', sourceIds: ['s1'] }], interpretations: [{ text: 'Synthetic interpretation.', claimIds: ['c1'] }], thesisCandidates: [], proposedChanges: [], coverage: [{ topic: 'synthetic', status: 'covered', code: 'ok' }], numericAnalysis: [{ name: 'synthetic', value: 1, unit: 'USD', sourceIds: ['s1'], observedAt: at }], artifacts: [] });
test('request, result and named error round trip with no private metadata', () => { for (const packet of [request(), result(), { schemaVersion: 1, kind: 'error', jobId: 'synthetic-job', occurredAt: at, code: 'data_unavailable', retryableRead: true }]) assert.deepEqual(parsePacket(JSON.stringify(packet)), packet); });
test('schema drift, unknown nested fields and self-authorized effects refuse', () => {
  assert.throws(() => validatePacket({ ...request(), schemaVersion: 2 }), /unsupported_schema_version/);
  assert.throws(() => validatePacket({ ...request(), identity: { ...request().identity, secret: 'canary' } }), /unknown_field/);
  for (const key of ['sheetMembership', 'authorized', 'rawBody', 'account', 'signedUrl']) assert.throws(() => validatePacket({ ...result(), [key]: 'canary' }), /unknown_field/);
});
test('bytes are bounded before parsing, malformed UTF8 and JSON refuse', () => {
  assert.throws(() => parsePacket(' '.repeat(PACKET_LIMITS.bytes + 1)), /packet_too_large/);
  assert.throws(() => parsePacket('{'), /packet_malformed/);
  assert.throws(() => parsePacket(new Uint8Array([0xff])), /packet_malformed/);
  const encoded = encodePacket(request());
  assert.deepEqual(parsePacket(encoded + ' '.repeat(PACKET_LIMITS.bytes - Buffer.byteLength(encoded))), request());
});
test('question exact byte boundary and multibyte overflow', () => {
  const packet = request(); packet.question = 'é'.repeat(PACKET_LIMITS.questionBytes / 2);
  assert.equal(validatePacket(packet).kind, 'request'); packet.question += 'x';
  assert.throws(() => validatePacket(packet), /packet_shape_invalid/);
});
test('strings, collections, sources, manifests, depth and non-json values bounded', () => {
  const packet = result(); const source = packet.sources[0];
  packet.sources = Array.from({ length: PACKET_LIMITS.sources }, (_, index) => ({ ...source, id: `s${index}` })); packet.claims = []; packet.interpretations = []; packet.numericAnalysis = [];
  assert.equal(validatePacket(packet).kind, 'result'); packet.sources.push({ ...source, id: 'extra' }); assert.throws(() => validatePacket(packet), /packet_shape_invalid/);
  const artifact = { reference: { id: 'a', sha256: hash }, mediaType: 'image/png' as const, bytes: 1 };
  const manifests = result(); manifests.artifacts = Array.from({ length: PACKET_LIMITS.manifests }, () => artifact); validatePacket(manifests); manifests.artifacts.push(artifact); assert.throws(() => validatePacket(manifests), /packet_shape_invalid/);
  assert.throws(() => validatePacket({ ...request(), question: 'x'.repeat(PACKET_LIMITS.stringBytes + 1) }), /string_too_large/);
  assert.throws(() => validatePacket({ ...request(), postContext: Array(PACKET_LIMITS.collection + 1).fill({}) }), /collection_too_large/);
  let deep: unknown = 'x'; for (let index = 0; index <= PACKET_LIMITS.depth; index += 1) deep = [deep]; assert.throws(() => validatePacket(deep), /packet_too_deep/);
  assert.throws(() => validatePacket({ ...request(), bad: undefined }), /packet_not_json/);
});
test('unknown first availability remains null and contradictory duplicate coverage cannot hide a limitation', () => {
  const packet = result(); packet.sources[0].availableAt = null; assert.equal(validatePacket(packet).kind, 'result');
  assert.equal(parsePacket(encodePacket(packet)).kind, 'result');
  assert.throws(() => validatePacket({ ...packet, sources: [{ ...packet.sources[0], availableAt: 'unknown' }] }), /packet_shape_invalid/);
  packet.coverage.push({ ...packet.coverage[0], status: 'unavailable', code: 'missing' }); assert.throws(() => validatePacket(packet), /duplicate_reference/);
});
test('references, duplicate identities, timestamps and non-finite analysis refuse', () => {
  const packet = result(); packet.claims[0].sourceIds = ['missing']; assert.throws(() => validatePacket(packet), /reference_missing/);
  const duplicate = result(); duplicate.sources.push(duplicate.sources[0]); assert.throws(() => validatePacket(duplicate), /duplicate_reference/);
  const future = result(); future.sources[0].availableAt = '2026-01-02T00:00:00.000Z'; assert.throws(() => validatePacket(future), /packet_time_invalid/);
  const nonfinite = result(); nonfinite.numericAnalysis[0].value = Infinity; assert.throws(() => validatePacket(nonfinite), /packet_shape_invalid/);
  assert.throws(() => validatePacket({ ...request(), deadlineAt: at }), /packet_time_invalid/);
});
