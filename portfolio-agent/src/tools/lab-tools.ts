import { withinSignal } from '@invinite-examples/research-data/budget';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { contentDigest } from '../data/provenance.ts';
import { verifyLabPin, type LabPin, type DailyResearchSession } from '../data/lab-input.ts';
import { PROCESS_LIMITS, fixedProcess, requireIsolation, RunnerRefusal, type Isolation } from './process-supervisor.ts';
import { record } from '../policy.ts';

type LabContractModule = { checkedAgentRequest: (value: unknown) => unknown; AGENT_LIMITS: { requestBytes: number; resultBytes: number } };
type LabStorageModule = { storeDailyInput: (snapshot: unknown, root: string) => Promise<unknown> };
function labContractModule(value: unknown): value is LabContractModule {
  if (!value || typeof value !== 'object') return false;
  const limits: unknown = Reflect.get(value, 'AGENT_LIMITS');
  return typeof Reflect.get(value, 'checkedAgentRequest') === 'function' && record(limits) && limits.requestBytes === PROCESS_LIMITS.requestBytes && limits.resultBytes === PROCESS_LIMITS.resultBytes;
}
function labStorageModule(value: unknown): value is LabStorageModule { return !!value && typeof value === 'object' && typeof Reflect.get(value, 'storeDailyInput') === 'function'; }
export type CaptureScope = { caseId: string; profile: string; templateId: string; configHash: string; rvol: boolean; verify: (signal: AbortSignal) => Promise<void> };
export type LabOptions = { release: string; capture?: CaptureScope; root: string; pin: LabPin; configPath: string; configHash: string; inputRoot: string; listingId: string; issuerId: string; supervisor: Isolation; daily: DailyResearchSession; deadline: number; signal: AbortSignal };
/** Host-only constructor. No root, config, pin or snapshot payload is a tool parameter. */
async function prepareLabTools(options: LabOptions) {
  const remaining = options.deadline - Date.now();
  if (!Number.isSafeInteger(options.deadline) || remaining <= 0) throw new RunnerRefusal('deadline');
  const jobSignal = AbortSignal.any([options.signal, AbortSignal.timeout(Math.min(PROCESS_LIMITS.wallMs, remaining))]);
  await requireIsolation(options.supervisor, 'lab', jobSignal, options.release);
  for (const path of ['scripts/agent-analysis.mjs', 'src/agent-analysis-contract.ts', 'public/study/daily-screens-v1.json']) if (!options.pin.files[path]) throw new RunnerRefusal('lab_pin_incomplete');
  await verifyLabPin(options.root, options.pin);
  const configBytes = await readFile(options.configPath);
  if (configBytes.length > 65536 || createHash('sha256').update(configBytes).digest('hex') !== options.configHash) throw new RunnerRefusal('lab_config_drift');
  const config: unknown = JSON.parse(configBytes.toString('utf8'));
  if (!record(config) || config.inputRoot !== options.inputRoot) throw new RunnerRefusal('lab_config_drift');
  const contract: unknown = await import(pathToFileURL(join(options.root, 'src/agent-analysis-contract.ts')).href);
  const storage: unknown = await import(pathToFileURL(join(options.root, 'scripts/daily-input.mjs')).href);
  if (!labContractModule(contract) || !labStorageModule(storage)) throw new RunnerRefusal('lab_contract_unavailable');
  const execute = async (request: unknown, signal: AbortSignal) => {
    await requireIsolation(options.supervisor, 'lab', signal, options.release);
    await verifyLabPin(options.root, options.pin);
    if (createHash('sha256').update(await readFile(options.configPath)).digest('hex') !== options.configHash) throw new RunnerRefusal('lab_config_drift');
    const checked: unknown = contract.checkedAgentRequest(request);
    const response = await fixedProcess(checked, { executable: process.execPath, args: [join(options.root, 'scripts/agent-analysis.mjs'), '--config', options.configPath], cwd: options.root }, { signal, deadline: options.deadline, requestBytes: contract.AGENT_LIMITS.requestBytes, maxBytes: contract.AGENT_LIMITS.resultBytes });
    await verifyLabPin(options.root, options.pin);
    let result: unknown; try { result = JSON.parse(response.stdout); } catch { throw new RunnerRefusal('lab_response'); }
    if (!record(result) || result.contract !== 'lab-analysis/1' || ![0, 2].includes(response.code ?? -1) || !record(result.pin)) throw new RunnerRefusal('lab_refused');
    return result;
  };
  const capabilities = await execute({ contract: 'lab-analysis/1', command: 'capabilities' }, jobSignal);
  if (!Array.isArray(capabilities.templates) || capabilities.templates.length < 1 || capabilities.templates.length > 32 || !capabilities.templates.every(template => record(template) && typeof template.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/u.test(template.id) && typeof template.configHash === 'string' && /^[a-f0-9]{64}$/u.test(template.configHash) && Array.isArray(template.variants) && template.variants.length === 2 && new Set(template.variants.map(variant => record(variant) ? variant.rvol : null)).size === 2 && template.variants.every(variant => record(variant) && typeof variant.rvol === 'boolean' && typeof variant.configHash === 'string' && /^[a-f0-9]{64}$/u.test(variant.configHash))) || !record(capabilities.exports)) throw new RunnerRefusal('lab_capabilities');
  let staged: Promise<string> | undefined; let busy = false; let dailyUsage: Awaited<ReturnType<DailyResearchSession['snapshot']>>['usage'] | null = null;
  const stage = () => staged ??= options.daily.snapshot().then(async snapshot => {
    dailyUsage = { ...snapshot.usage };
    await options.daily.listing(options.listingId, options.issuerId);
    if (contentDigest(snapshot.snapshot) !== snapshot.id) throw new RunnerRefusal('lab_snapshot_drift');
    const stored = await storage.storeDailyInput(snapshot.snapshot, options.inputRoot);
    if (!record(stored) || stored.id !== snapshot.id) throw new RunnerRefusal('lab_snapshot_drift');
    return snapshot.id;
  });
  const commands = ['analyze', 'simulate'];
  const zonesCapability = record(capabilities.zones) ? capabilities.zones : undefined;
  const zonesReady = zonesCapability?.status === 'local-development-ready';
  if (zonesReady) commands.push('zones');
  let captureBinding: Omit<CaptureScope, 'verify'> | undefined;
  const captureCapability = record(capabilities.exports.capture) ? capabilities.exports.capture : undefined;
  const captureScope = options.capture;
  if (captureCapability?.status === 'supported' && captureScope && typeof captureScope.verify === 'function' && /^[a-f0-9]{64}$/u.test(captureScope.caseId) && Array.isArray(captureCapability.profiles) && captureCapability.profiles.includes(captureScope.profile) && typeof config.casesRoot === 'string' && typeof config.outputRoot === 'string' && record(config.use) && config.privateRights && config.approvals && config.confirmed === true) {
    const template = capabilities.templates.find(candidate => record(candidate) && candidate.id === captureScope.templateId);
    if (record(template) && Array.isArray(template.variants) && template.variants.some(variant => record(variant) && variant.configHash === captureScope.configHash && variant.rvol === captureScope.rvol)) {
      try { await withinSignal(captureScope.verify(jobSignal), jobSignal); captureBinding = Object.freeze({ caseId: captureScope.caseId, profile: captureScope.profile, templateId: captureScope.templateId, configHash: captureScope.configHash, rvol: captureScope.rvol }); commands.push('capture'); }
      catch { if (jobSignal.aborted) throw new RunnerRefusal('deadline'); /* Optional scope unavailable; numeric discovery remains usable. */ }
    }
  }
  const effectiveCapabilities: Record<string, unknown> = { ...capabilities, exports: { ...capabilities.exports, capture: captureBinding ? { ...captureCapability, status: 'supported', binding: captureBinding } : captureCapability?.status === 'supported' ? { status: 'unavailable', reason: 'trusted-capture-scope-required' } : captureCapability ?? { status: 'unavailable', reason: 'capture-capability-unavailable' } } };
  return {
    release: options.release, capabilities: effectiveCapabilities, commands: Object.freeze([...commands]), captureBinding, dataUsage: () => dailyUsage, listingId: options.listingId, issuerId: options.issuerId,
    async call(command: string, args: unknown, signal: AbortSignal) {
      const active = AbortSignal.any([jobSignal, signal]);
      if (active.aborted) throw new RunnerRefusal('cancelled');
      if (command === 'zones' && !zonesReady) return { status: 'zones_unavailable', reason: typeof zonesCapability?.reason === 'string' ? zonesCapability.reason : 'pinned-lab-consumer-and-render-receipt-unverified' };
      const allowedKeys = command === 'zones' ? ['listingId', 'timeframe'] : ['listingId', 'templateId', 'configHash', 'timeframe', 'contextBars', 'rvol', ...(command === 'capture' ? ['caseId', 'profile'] : [])];
      if (!commands.includes(command) || !record(args) || args.listingId !== options.listingId || Object.keys(args).some(key => !allowedKeys.includes(key))) throw new RunnerRefusal('lab_arguments');
      if (command === 'capture' && (!captureBinding || args.caseId !== captureBinding.caseId || args.profile !== captureBinding.profile || args.templateId !== captureBinding.templateId || args.configHash !== captureBinding.configHash || args.rvol !== captureBinding.rvol)) throw new RunnerRefusal('lab_arguments');
      if (busy) throw new RunnerRefusal('lab_busy');
      busy = true;
      try {
      if (command === 'capture') { try { await withinSignal(captureScope!.verify(active), active); } catch { throw new RunnerRefusal(active.aborted ? 'cancelled' : 'capture_scope_unavailable'); } }
      const datasetId = await withinSignal(stage(), active);
      const result = await execute({ ...args, contract: 'lab-analysis/1', command, pin: capabilities.pin, datasetId }, active);
      if (!isDeepStrictEqual(result.pin, capabilities.pin) || !record(result.identity) || result.identity.datasetId !== datasetId || result.identity.listingId !== args.listingId || (command !== 'zones' && result.identity.configHash !== args.configHash)) throw new RunnerRefusal('lab_identity');
      if (command === 'capture' && (!record(result.capture) || result.capture.status !== 'complete' || !Array.isArray(result.capture.artifacts) || result.capture.artifacts.length !== 3)) throw new RunnerRefusal('lab_capture_incomplete');
      return result;
      } catch (error) { throw active.aborted ? new RunnerRefusal('cancelled') : error instanceof RunnerRefusal ? error : new RunnerRefusal('lab_unavailable'); }
      finally { busy = false; }
    },
  };
}
export async function createLabTools(options: LabOptions) {
  try { return await prepareLabTools(options); }
  catch (error) { throw error instanceof RunnerRefusal ? error : new RunnerRefusal('lab_unavailable'); }
}
