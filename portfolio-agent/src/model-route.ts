// This is an admission contract, not a login client or entitlement assertion.
export const REQUIRED_MODEL = 'claude-sonnet-5-5';
export const PI_ROUTE = Object.freeze({ integration: 'pi', version: '1.8.0', adapterVersion: '1.8.0', provider: 'anthropic', api: 'anthropic-messages', model: REQUIRED_MODEL });
export const PI_ENDPOINT = 'https://api.anthropic.com/v1/messages';
export type Route = { integration: string; version: string; adapterVersion: string; provider: string; api: string; model: string };
export type Witness = 'matched' | 'mismatch' | 'uncaptured';
export const MODEL_REFUSALS = ['integration_unverified', 'model_unavailable', 'route_unsupported', 'consent_missing', 'paid_route', 'api_key_injection', 'credential_unverified', 'fallback_configured', 'auth_home_unsafe', 'model_mismatch', 'model_uncaptured', 'capability_unverified', 'login_expired', 'permission_refused', 'quota_exhausted', 'refresh_failed', 'provider_failed', 'model_paused'] as const;
export type ModelRefusalCode = typeof MODEL_REFUSALS[number];
export class ModelRouteRefusal extends Error {
  readonly code: ModelRefusalCode;
  constructor(code: ModelRefusalCode) { const safeCode = MODEL_REFUSALS.includes(code) ? code : 'provider_failed'; super(safeCode); this.code = safeCode; }
}
export function refuse(code: ModelRefusalCode): never { throw new ModelRouteRefusal(code); }
export type RouteInspection = {
  route: Route;
  catalog: { provider: string; id: string; api: string; input: readonly string[] }[];
  consent: { route: Route; termsAccepted: boolean; subscriptionConfirmed: boolean; extraSpendEnabled: boolean } | null;
  credentials: { source: 'oauth' | 'api_key' | 'unknown'; provider: string; runtimeOverride: boolean; modelConfigKey: boolean; environmentKeyNames: readonly string[] };
  authHome: { persistent: boolean; outsideSource: boolean; directoryMode: number; fileMode: number; symlink: boolean };
  // A closed adapter projection. Unknown settings must be refused by the adapter,
  // not silently omitted here. Auxiliary calls must pass this same gate themselves.
  settings: { fallbacks: readonly string[]; accountRotation: boolean; extraCredits: boolean; auxiliaryRoutes: readonly string[]; paidReviewer: boolean; unknownSettings: boolean };
};
export type CapabilityEvidence = { tools: 'passed' | 'failed' | 'unchecked'; image: 'passed' | 'failed' | 'unchecked' };
function sameRoute(left: Route, right: Route): boolean { return ['integration', 'version', 'adapterVersion', 'provider', 'api', 'model'].every(key => Reflect.get(left, key) === Reflect.get(right, key)); }
// Names only: never pass values from env or credentials to this contract or a log.
export function isModelKeyName(name: string): boolean {
  if (['INVINITE_DATA_API_KEY', 'MASSIVE_API_KEY'].includes(name)) return false;
  return /(?:API_KEY|APIKEY)$/.test(name) || /^(?:OPENAI|ANTHROPIC|GEMINI|GOOGLE|AZURE_OPENAI|OPENROUTER|XAI|GROQ|MISTRAL|COHERE|DEEPSEEK|AWS|CODEX|PI|AI_GATEWAY).*?(?:KEY|TOKEN|CREDENTIALS|PROFILE)$/.test(name) || ['AWS_ACCESS_KEY_ID', 'AWS_BEARER_TOKEN_BEDROCK'].includes(name);
}
export function assertSubscriptionRoute(inspection: RouteInspection, verifiedRoute: Route | null = PI_ROUTE): void {
  if (!verifiedRoute) refuse('integration_unverified');
  if (!sameRoute(inspection.route, verifiedRoute) || inspection.route.model !== REQUIRED_MODEL) refuse('route_unsupported');
  const catalogModel = inspection.catalog.find(entry => entry.provider === verifiedRoute.provider && entry.id === REQUIRED_MODEL && entry.api === verifiedRoute.api);
  if (!catalogModel || !catalogModel.input.includes('text')) refuse('model_unavailable');
  const consent = inspection.consent;
  if (!consent || !sameRoute(consent.route, verifiedRoute) || consent.termsAccepted !== true || consent.subscriptionConfirmed !== true) refuse('consent_missing');
  if (consent.extraSpendEnabled !== false) refuse('paid_route');
  const credentials = inspection.credentials;
  if (credentials.runtimeOverride !== false || credentials.modelConfigKey !== false || credentials.environmentKeyNames.some(isModelKeyName)) refuse('api_key_injection');
  if (credentials.source !== 'api_key' || credentials.provider !== verifiedRoute.provider) refuse('credential_unverified');
  const home = inspection.authHome;
  if (home.persistent !== true || home.outsideSource !== true || home.directoryMode !== 0o700 || home.fileMode !== 0o600 || home.symlink !== false) refuse('auth_home_unsafe');
  const settings = inspection.settings;
  if (settings.fallbacks.length || settings.accountRotation !== false || settings.extraCredits !== false || settings.auxiliaryRoutes.length || settings.paidReviewer !== false || settings.unknownSettings !== false) refuse('fallback_configured');
}
// Only a raw provider response model field qualifies. Pi's AssistantMessage.model
// is request-derived in 1.8.0 and MUST be represented as request-derived here.
export function servedIdentity(echo: { origin: 'provider-response' | 'request-derived'; model: string | null }): Witness {
  if (echo.origin !== 'provider-response' || !echo.model) return 'uncaptured';
  return echo.model === REQUIRED_MODEL ? 'matched' : 'mismatch';
}
// Attach observe ONLY to Pi's supported onProviderStreamEvent callback. Never
// attach it to a request/payload callback or pass user/tool text as provider data.
// Retains no stream event, header, response body or arbitrary provider prose.
export function createProviderIdentityObserver() {
  let witness: Witness = 'uncaptured';
  const ownData = (record: object, key: string): unknown => {
    try { const descriptor = Object.getOwnPropertyDescriptor(record, key); return descriptor && 'value' in descriptor ? descriptor.value : undefined; }
    catch { refuse('provider_failed'); }
  };
  const observe = (event: unknown): void => {
    if (typeof event !== 'object' || event === null || Array.isArray(event)) return;
    // Constant-count own-data reads: do not invoke getters, traverse prototypes,
    // enumerate payloads, stringify values or keep an unbounded model/body.
    let reportedModel = ownData(event, 'modelVersion');
    if (reportedModel === undefined) {
      const eventType = ownData(event, 'type');
      if (eventType === 'message_start') {
        const message = ownData(event, 'message');
        if (typeof message === 'object' && message !== null && !Array.isArray(message)) reportedModel = ownData(message, 'model');
      } else if (eventType === 'response.created' || eventType === 'response.completed' || eventType === 'response.incomplete') {
        const response = ownData(event, 'response');
        if (typeof response === 'object' && response !== null && !Array.isArray(response)) reportedModel = ownData(response, 'model');
      } else {
        return;
      }
    }
    if (typeof reportedModel !== 'string' || !reportedModel) return;
    if (reportedModel.length > 128 || reportedModel !== REQUIRED_MODEL) { witness = 'mismatch'; refuse('model_mismatch'); }
    if (witness !== 'mismatch') witness = 'matched';
  };
  return {
    observe,
    witness: (): Witness => witness,
    echo: (): { origin: 'provider-response'; model: string } => {
      if (witness !== 'matched') refuse(witness === 'mismatch' ? 'model_mismatch' : 'model_uncaptured');
      return { origin: 'provider-response', model: REQUIRED_MODEL };
    },
  };
}
export function assertLiveEvidence(witness: Witness, capabilities: CapabilityEvidence, needs: { tools: boolean; image: boolean }): void {
  if (witness !== 'matched') refuse(witness === 'mismatch' ? 'model_mismatch' : 'model_uncaptured');
  if ((needs.tools && capabilities.tools !== 'passed') || (needs.image && capabilities.image !== 'passed')) refuse('capability_unverified');
}
export type SubscriptionAdapter<T> = {
  // inspect must read the current resolved provenance (including stored type),
  // permissions and settings. Never cache this across calls or perform refresh here.
  inspect: () => Promise<RouteInspection>;
  invoke: () => Promise<{ value: T; echo: { origin: 'provider-response' | 'request-derived'; model: string | null } }>;
};
export async function invokeSubscription<T>(adapter: SubscriptionAdapter<T>, verifiedRoute: Route | null, evidence: { witness: Witness; capabilities: CapabilityEvidence; needs: { tools: boolean; image: boolean } }, probe = false): Promise<{ value: T; witness: Witness }> {
  // Probes require the same consent/billing/auth gates but may establish a witness.
  let result: Awaited<ReturnType<SubscriptionAdapter<T>['invoke']>>;
  try {
    assertSubscriptionRoute(await adapter.inspect(), verifiedRoute);
    if (!probe) assertLiveEvidence(evidence.witness, evidence.capabilities, evidence.needs);
    result = await adapter.invoke();
  } catch (error) { throw sanitizeModelFailure(error); }
  const witness = servedIdentity(result.echo);
  if (witness !== 'matched') refuse(witness === 'mismatch' ? 'model_mismatch' : 'model_uncaptured');
  return { value: result.value, witness };
}
// Transport adapters classify their HTTP/status/refresh outcome using these codes;
// arbitrary message text, token values and causes are never persisted or rethrown.
export function sanitizeModelFailure(error: unknown): ModelRouteRefusal {
  return error instanceof ModelRouteRefusal ? new ModelRouteRefusal(error.code) : new ModelRouteRefusal('provider_failed');
}
