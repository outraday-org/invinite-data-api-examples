import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonicalJson, digest, validatePolicy, validateProjection } from './policy.ts';
import type { Json } from './policy.ts';
import { policyFixture } from './policy-fixture.ts';
const now = Date.parse('2026-12-15T12:00:00.000Z');
test('complete synthetic investment fixture validates, canonical order is stable', () => {
  assert.deepEqual(validatePolicy(policyFixture(), now), []);
  assert.equal(digest({ b: 2, a: 1 }), digest({ a: 1, b: 2 }));
  for (const value of [NaN, Infinity, undefined, new Date()]) assert.throws(() => canonicalJson(value));
});
test('fixed USD fee is explicit, and old basis-point-only fees do not validate or alias', () => {
 const policy = policyFixture(); policy.fields.friction = { status: 'approved', value: { feePerTradeUsd: 1, slippageBps: 0, rationale: 'Synthetic fixed USD1 fee' } };
 assert.deepEqual(validatePolicy(policy, now), []);
 policy.fields.friction = { status: 'approved', value: { feesBps: 1, slippageBps: 0, rationale: 'Wrong cost unit' } };
 assert.ok(validatePolicy(policy, now).includes('invalid_value:friction'));
});
test('risk unknowns, empty approvals, invalid clocks and calendars fail closed', () => {
  const invalid: [string, Json][] = [['risk', {}], ['risk', false], ['risk', 0], ['calendar', { exchange: 'not-a-calendar' }], ['entryEvidence', '']];
  for (const [field, value] of invalid) {
    const policy = policyFixture(); policy.fields[String(field)] = { status: 'approved', value };
    assert.ok(validatePolicy(policy, now).length);
  }
  const missing = policyFixture(); delete missing.fields.risk;
  assert.ok(validatePolicy(missing, now).includes('missing_field:risk'));
  assert.ok(validatePolicy(policyFixture(), Date.parse('2027-01-01T00:00:00.000Z')).includes('policy_not_current'));
  const malformed = policyFixture(); malformed.effectiveAt = '2026-02-30T00:00:00.000Z';
  assert.ok(validatePolicy(malformed, now).includes('policy_window_invalid'));
});
test('historical USD long-only/no-leverage proposals are not schema defaults', () => {
  const policy = policyFixture();
  policy.fields.startingState = { status: 'approved', value: { capital: 10000, currency: 'EUR', existingHoldings: 'Synthetic empty state', startConvention: 'Fixture' } };
  policy.fields.risk = { status: 'approved', value: { maxPositionFraction: 0.1, maxPositions: 10, maxGrossExposure: 1.2, maxSectorFraction: 0.3, minCashFraction: 0.1, leverage: 'paper-margin', shorting: true } };
  assert.deepEqual(validatePolicy(policy, now), []);
  // Schema validity grants no pricing, FX, margin or execution capability.
});

test('unknown nested fields and unsupported public envelope are rejected', () => {
  const policy = policyFixture();
  policy.fields.objective = { status: 'approved', value: { purpose: 'test', mode: 'prospective-paper', noReturnGuarantee: true, sheetId: 'private' } };
  assert.ok(validatePolicy(policy, now).includes('invalid_value:objective'));
  assert.deepEqual(validateProjection({ accountId: 'private' }, now), ['projection_shape_invalid']);
});
test('generated repository policy projection validates cleanly with current digest and expiry', () => {
  const projection = JSON.parse(readFileSync(new URL('../strategy/policy.json', import.meta.url), 'utf8'));
  const blockers = validateProjection(projection, Date.parse('2026-12-17T12:00:00.000Z'));
  assert.deepEqual(blockers, []);
  assert.equal(projection.investment.fields.entryEvidence.status, 'approved');
  assert.equal(projection.investment.fields.calendar.status, 'approved');
  assert.equal(projection.investment.expiresAt, '2027-03-17T00:00:00.000Z');
  assert.ok(!blockers.includes('projection_digest_mismatch'));
});
