import { privateDirectory } from './tools/private-directory.ts';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { assertSubscriptionRoute, sanitizeModelFailure, PI_ROUTE, isModelKeyName, type RouteInspection, type CapabilityEvidence, type Witness } from './model-route.ts';
import { record } from './policy.ts';
import { requireIsolation, RunnerRefusal, type Isolation } from './tools/process-supervisor.ts';
/** Trusted launcher API only; never reads an existing login during import/preflight/tests. */
async function prepareRuntime(options: { release: string; authDir: string; cwd: string; agentDir: string; supervisor: Isolation; signal: AbortSignal; consent: () => Promise<RouteInspection['consent']>; capabilities: CapabilityEvidence; identityWitness: Witness }) {
  const preparedOptions = { ...options, capabilities: Object.freeze({ ...options.capabilities }) };
  await requireIsolation(preparedOptions.supervisor, 'pi', preparedOptions.signal, preparedOptions.release);
  const inside = (base: string, target: string) => { const part = relative(base, target); return !isAbsolute(part) && part !== '..' && !part.startsWith(`..${sep}`); };
  const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
  if (!isAbsolute(preparedOptions.authDir) || [preparedOptions.cwd, preparedOptions.agentDir, sourceRoot].some(target => !isAbsolute(target) || inside(preparedOptions.authDir, target) || inside(target, preparedOptions.authDir))) throw new RunnerRefusal('auth_home_unsafe');
  const path = join(preparedOptions.authDir, 'auth.json');
  const inspectStored = async () => {
    if (preparedOptions.authDir === preparedOptions.cwd || preparedOptions.agentDir === preparedOptions.authDir) throw new RunnerRefusal('auth_home_unsafe');
    const dir = await privateDirectory(preparedOptions.authDir).catch(() => { throw new RunnerRefusal('auth_home_unsafe'); }); const file = await lstat(path);
    if (!file.isFile() || file.isSymbolicLink() || file.uid !== dir.uid || (file.mode & 0o777) !== 0o600 || file.nlink !== 1 || file.size > 65536 || await realpath(path) !== path) throw new RunnerRefusal('auth_home_unsafe');
    const stored: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!record(stored) || Object.keys(stored).length !== 1 || !record(stored.anthropic) || stored.anthropic.type !== 'api_key' || typeof stored.anthropic.key !== 'string' || !stored.anthropic.key) throw new RunnerRefusal('credential_unverified');
    // Persistence is the trusted Pi supervisor's credentials-mount obligation,
    // not something inferred merely from a temporary directory's POSIX mode.
    return { directoryMode: dir.mode & 0o777, fileMode: file.mode & 0o777, persistent: true, outsideSource: true, symlink: false };
  };
  // Reject ambient model keys BEFORE constructing any credential/runtime object.
  if (Object.keys(process.env).some(isModelKeyName)) throw new RunnerRefusal('api_key_injection');
  await inspectStored();
  const runtime = await ModelRuntime.create({ authPath: path, modelsPath: null, allowModelNetwork: false, refreshOnCreate: false, signal: preparedOptions.signal });
  const inspect = async (): Promise<RouteInspection> => {
    try {
    await requireIsolation(preparedOptions.supervisor, 'pi', preparedOptions.signal, preparedOptions.release);
    const home = await inspectStored();
    const auth = await runtime.checkAuth(PI_ROUTE.provider, { signal: preparedOptions.signal });
    const selected = runtime.getModel(PI_ROUTE.provider, PI_ROUTE.model);
    if (!selected) throw new RunnerRefusal('model_unavailable');
    const configured = runtime.getProviderAuthStatus(PI_ROUTE.provider);
    const inspection: RouteInspection = { route: PI_ROUTE, catalog: runtime.getModels(PI_ROUTE.provider).map(model => ({ provider: model.provider, id: model.id, api: model.api, input: model.input })), consent: await preparedOptions.consent(), credentials: { source: auth?.type ?? 'unknown', provider: PI_ROUTE.provider, runtimeOverride: configured.source === 'runtime' || auth?.type !== 'api_key', modelConfigKey: runtime.getRegisteredProviderIds().length > 0, environmentKeyNames: Object.keys(process.env).filter(isModelKeyName) }, authHome: home, settings: { fallbacks: [], accountRotation: false, extraCredits: false, auxiliaryRoutes: [], paidReviewer: false, unknownSettings: false } };
    // Complete effective settings are authored by makePiSession's in-memory manager,
    // modelsPath:null forbids ambient model config, no extension providers are loaded.
    assertSubscriptionRoute(inspection); return inspection;
    } catch (error) { throw error instanceof RunnerRefusal ? error : sanitizeModelFailure(error); }
  };
  await inspect();
  return { release: preparedOptions.release, runtime, inspect, capabilities: preparedOptions.capabilities, identityWitness: preparedOptions.identityWitness, supervisor: preparedOptions.supervisor, cwd: preparedOptions.cwd, agentDir: preparedOptions.agentDir };
}
export async function subscriptionRuntime(options: Parameters<typeof prepareRuntime>[0]) {
  try { return await prepareRuntime(options); }
  catch (error) { throw error instanceof RunnerRefusal ? error : sanitizeModelFailure(error); }
}
