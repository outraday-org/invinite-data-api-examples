import test from 'node:test';
import assert from 'node:assert/strict';
import { PI_ROUTE, REQUIRED_MODEL, ModelRouteRefusal, assertSubscriptionRoute, assertLiveEvidence, invokeSubscription, servedIdentity, sanitizeModelFailure, createProviderIdentityObserver } from './model-route.ts';
import type { RouteInspection } from './model-route.ts';
const fixture = (): RouteInspection => ({ route: { ...PI_ROUTE }, catalog: [{ provider: PI_ROUTE.provider, id: REQUIRED_MODEL, api: PI_ROUTE.api, input: ['text', 'image'] }], consent: { route: { ...PI_ROUTE }, termsAccepted: true, subscriptionConfirmed: true, extraSpendEnabled: false }, credentials: { source: 'api_key', provider: 'google', runtimeOverride: false, modelConfigKey: false, environmentKeyNames: [] }, authHome: { persistent: true, outsideSource: true, directoryMode: 0o700, fileMode: 0o600, symlink: false }, settings: { fallbacks: [], accountRotation: false, extraCredits: false, auxiliaryRoutes: [], paidReviewer: false, unknownSettings: false } });
const throws = (work: () => unknown, code: string) => assert.throws(work, error => error instanceof ModelRouteRefusal && error.code === code && error.message === code);
test('fixture only: exact Pi route admitted; null integration never admitted', () => { assertSubscriptionRoute(fixture()); throws(() => assertSubscriptionRoute(fixture(), null), 'integration_unverified'); });
const cases: [string, (value: RouteInspection) => void, string][] = [
  ['absent model', value => { value.catalog = []; }, 'model_unavailable'],
  ['alias', value => { value.route.model = 'gpt-6.1'; }, 'route_unsupported'],
  ['wrong provider', value => { value.route.provider = 'openai-codex'; }, 'route_unsupported'],
  ['wrong version', value => { value.route.version = 'latest'; }, 'route_unsupported'],
  ['missing consent', value => { value.consent = null; }, 'consent_missing'],
  ['paid workspace', value => { if (value.consent) value.consent.extraSpendEnabled = true; }, 'paid_route'],
  ['stored oauth mismatch', value => { value.credentials.source = 'oauth'; }, 'credential_unverified'],
  ['runtime key', value => { value.credentials.runtimeOverride = true; }, 'api_key_injection'],
  ['model config key', value => { value.credentials.modelConfigKey = true; }, 'api_key_injection'],
  ['env key', value => { value.credentials.environmentKeyNames = ['OPENAI_API_KEY']; }, 'api_key_injection'],
  ['unknown credential', value => { value.credentials.source = 'unknown'; }, 'credential_unverified'],
  ['wrong credential provider', value => { value.credentials.provider = 'anthropic'; }, 'credential_unverified'],
  ['fallback', value => { value.settings.fallbacks = ['another']; }, 'fallback_configured'],
  ['rotation', value => { value.settings.accountRotation = true; }, 'fallback_configured'],
  ['credits', value => { value.settings.extraCredits = true; }, 'fallback_configured'],
  ['auxiliary', value => { value.settings.auxiliaryRoutes = ['vision']; }, 'fallback_configured'],
  ['review', value => { value.settings.paidReviewer = true; }, 'fallback_configured'],
  ['unknown settings', value => { value.settings.unknownSettings = true; }, 'fallback_configured'],
  ['temporary home', value => { value.authHome.persistent = false; }, 'auth_home_unsafe'],
  ['world readable', value => { value.authHome.fileMode = 0o644; }, 'auth_home_unsafe'],
  ['symlink home', value => { value.authHome.symlink = true; }, 'auth_home_unsafe'],
];
for (const [label, change, code] of cases) test(`fixture refusal: ${label}`, () => { const value = fixture(); change(value); throws(() => assertSubscriptionRoute(value), code); });
test('provider and ambient credential variables cannot choose a different billing route', () => {
  for (const name of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'AZURE_OPENAI_KEY', 'OPENAI_ACCESS_TOKEN', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_BEARER_TOKEN_BEDROCK', 'AWS_PROFILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'NEW_VENDOR_API_KEY']) {
    const value = fixture(); value.credentials.environmentKeyNames = [name];
    throws(() => assertSubscriptionRoute(value), 'api_key_injection');
  }
  const value = fixture(); value.credentials.environmentKeyNames = ['INVINITE_DATA_API_KEY', 'MASSIVE_API_KEY']; assertSubscriptionRoute(value);
});
test('identity has three states, and request echo never counts', () => {
  assert.equal(servedIdentity({ origin: 'provider-response', model: REQUIRED_MODEL }), 'matched');
  assert.equal(servedIdentity({ origin: 'provider-response', model: 'other' }), 'mismatch');
  assert.equal(servedIdentity({ origin: 'provider-response', model: null }), 'uncaptured');
  assert.equal(servedIdentity({ origin: 'request-derived', model: REQUIRED_MODEL }), 'uncaptured');
});
test('raw provider observer captures only supported response-event identity, no request/body retention', () => {
  const observer = createProviderIdentityObserver();
  for (const event of [null, {}, { model: REQUIRED_MODEL }, { type: 'request', response: { model: REQUIRED_MODEL } }, { type: 'response.created', response: {} }]) observer.observe(event);
  assert.equal(observer.witness(), 'uncaptured');
  throws(() => observer.echo(), 'model_uncaptured');
  observer.observe({ type: 'response.created', response: { model: REQUIRED_MODEL, ignoredSecret: 'synthetic-body-not-retained' } });
  assert.deepEqual(observer.echo(), { origin: 'provider-response', model: REQUIRED_MODEL });
  assert.equal(observer.witness(), 'matched');
  assert.equal(JSON.stringify(observer.echo()).includes('synthetic-body'), false);
});
test('raw identity mismatch is immediately fatal and cannot be healed by a later matching event', () => {
  const observer = createProviderIdentityObserver();
  observer.observe({ type: 'response.created', response: { model: REQUIRED_MODEL } });
  throws(() => observer.observe({ type: 'response.completed', response: { model: 'different-model' } }), 'model_mismatch');
  observer.observe({ type: 'response.completed', response: { model: REQUIRED_MODEL } });
  assert.equal(observer.witness(), 'mismatch');
  throws(() => observer.echo(), 'model_mismatch');
});
test('raw-event extraction ignores getters/inherited fields and rejects oversized/conflicting identities without prose', () => {
  const observer = createProviderIdentityObserver();
  let getters = 0;
  observer.observe(Object.create({ type: 'response.created', response: { model: REQUIRED_MODEL } }));
  observer.observe({ type: 'response.created', response: { get model() { getters += 1; return REQUIRED_MODEL; } } });
  observer.observe({ get type() { getters += 1; return 'response.created'; }, response: { model: REQUIRED_MODEL } });
  assert.equal(getters, 0); assert.equal(observer.witness(), 'uncaptured');
  throws(() => observer.observe({ type: 'response.created', response: { model: 'x'.repeat(129) } }), 'model_mismatch');
  assert.equal(observer.witness(), 'mismatch');
  const malicious = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error('synthetic-secret-proxy'); } });
  throws(() => createProviderIdentityObserver().observe(malicious), 'provider_failed');
});
test('tool and image probes are independent from text authentication/catalog', () => {
  const capabilities = { tools: 'unchecked', image: 'unchecked' } as const;
  assertLiveEvidence('matched', capabilities, { tools: false, image: false });
  throws(() => assertLiveEvidence('matched', capabilities, { tools: true, image: false }), 'capability_unverified');
  throws(() => assertLiveEvidence('matched', { tools: 'passed', image: 'unchecked' }, { tools: true, image: true }), 'capability_unverified');
  throws(() => assertLiveEvidence('uncaptured', capabilities, { tools: false, image: false }), 'model_uncaptured');
});
test('fresh inspection each invocation; no provider call on drift, no retry on failure', async () => {
  let calls = 0;
  const inspection = fixture();
  const evidence = { witness: 'matched', capabilities: { tools: 'passed', image: 'unchecked' }, needs: { tools: true, image: false } } as const;
  const adapter = { inspect: async () => inspection, invoke: async () => { calls += 1; return { value: 'fixture', echo: { origin: 'provider-response', model: REQUIRED_MODEL } as const }; } };
  assert.equal((await invokeSubscription(adapter, PI_ROUTE, evidence)).value, 'fixture');
  inspection.credentials.runtimeOverride = true;
  await assert.rejects(invokeSubscription(adapter, PI_ROUTE, evidence), { message: 'api_key_injection' });
  assert.equal(calls, 1);
  inspection.credentials.runtimeOverride = false;
  for (const code of ['refresh_failed', 'quota_exhausted', 'login_expired', 'permission_refused'] as const) {
    await assert.rejects(invokeSubscription({ ...adapter, invoke: async () => { calls += 1; throw new ModelRouteRefusal(code); } }, PI_ROUTE, evidence), { message: code });
  }
  assert.equal(calls, 5);
});
test('probe retains no result for mismatched or request-derived identity; raw errors sanitized', async () => {
  const evidence = { witness: 'uncaptured', capabilities: { tools: 'unchecked', image: 'unchecked' }, needs: { tools: false, image: false } } as const;
  for (const origin of ['provider-response', 'request-derived'] as const) {
    await assert.rejects(invokeSubscription({ inspect: async () => fixture(), invoke: async () => ({ value: 'discard', echo: { origin, model: 'other' } }) }, PI_ROUTE, evidence, true), { message: origin === 'provider-response' ? 'model_mismatch' : 'model_uncaptured' });
  }
  await assert.rejects(invokeSubscription({ inspect: async () => { throw new Error('synthetic-token-inspection'); }, invoke: async () => { throw new Error('must-not-call'); } }, PI_ROUTE, evidence, true), { message: 'provider_failed' });
  assert.equal(JSON.stringify(sanitizeModelFailure(new Error('Bearer synthetic-secret'))).includes('synthetic-secret'), false);
});
