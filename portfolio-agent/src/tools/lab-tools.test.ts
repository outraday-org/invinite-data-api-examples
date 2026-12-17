import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { contentDigest } from '../data/provenance.ts';
import { DailyResearchSession } from '../data/lab-input.ts';
import { fixedProcess, labEnvironment, requireIsolation } from './process-supervisor.ts';
import Value from 'typebox/value';
import { domainTools } from '../native-extension.ts';
import { createLabTools } from './lab-tools.ts';
import { hash, isolation } from '../../test/runner-fixture.ts';

const scratch = async () => { if (!process.env.TEST_TMP_ROOT) throw new Error('TEST_TMP_ROOT required'); return mkdtemp(join(process.env.TEST_TMP_ROOT, 'lab-runner-fixture-')); };
test('no supervisor is a real gate, not an unenforced resource-limit claim', async () => { await assert.rejects(requireIsolation(undefined, 'lab', new AbortController().signal), /isolation_required/); });
test('browser/encoder environment excludes EVERY ambient token, auth HOME and loader option', () => { assert.deepEqual(Object.keys(labEnvironment()).sort(), ['LANG', 'PATH', 'TZ']); assert.equal(labEnvironment().PATH, [dirname(process.execPath), '/usr/bin', '/bin', ...(process.platform === 'darwin' ? ['/opt/homebrew/bin'] : [])].join(':')); });
test('fixed subprocess typed stdin/argv and bounded output, no shell interpolation', async () => { const root = await scratch(); try {
  const worker = join(root, 'fake.mjs'); await writeFile(worker, 'let s="";for await(const c of process.stdin)s+=c;process.stdout.write(JSON.stringify({input:JSON.parse(s),env:Object.keys(process.env)}));');
  const command = { executable: process.execPath, args: [worker], cwd: root }; const result = await fixedProcess({ text: '$(touch forbidden); `whoami`' }, command, { signal: new AbortController().signal, deadline: Date.now() + 5000, requestBytes: 1000, maxBytes: 1000 });
  assert.equal(result.cleanup, 'group_exited'); assert.deepEqual(JSON.parse(result.stdout).env.filter((name: string) => process.platform !== 'darwin' || name !== '__CF_USER_TEXT_ENCODING').sort(), ['LANG', 'PATH', 'TZ']); assert.match(result.stdout, /touch forbidden/);
  await assert.rejects(fixedProcess({}, command, { signal: new AbortController().signal, deadline: Date.now() + 5000, requestBytes: 1000, maxBytes: 1 }), /result_bytes/);
} finally { await rm(root, { recursive: true, force: true }); } });
test('deadline kills TERM-ignoring worker group with bounded KILL escalation', async () => { const root = await scratch(); try { const worker = join(root, 'hang.mjs'); await writeFile(worker, 'process.on("SIGTERM",()=>undefined);setInterval(()=>undefined,100);'); const start = Date.now(); await assert.rejects(fixedProcess({}, { executable: process.execPath, args: [worker], cwd: root }, { signal: new AbortController().signal, deadline: Date.now() + 150, requestBytes: 1000, maxBytes: 1000, graceMs: 50 }), /deadline/); assert.ok(Date.now() - start < 2000); } finally { await rm(root, { recursive: true, force: true }); } });
test('actual child and descendant: positive marker control, cancellation, no orphan side effect', async () => {
  const root = await scratch();
  try {
    const ready = join(root, 'ready'); const marker = join(root, 'marker'); const worker = join(root, 'tree.mjs');
    const descendant = `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(ready)},'ready');setTimeout(()=>fs.writeFileSync(${JSON.stringify(marker)},'alive'),300);`;
    await writeFile(worker, `import{spawn}from'node:child_process';const child=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});child.on('close',()=>process.exit(0));`);
    const command = { executable: process.execPath, args: [worker], cwd: root };
    await fixedProcess({}, command, { signal: new AbortController().signal, deadline: Date.now() + 5000, requestBytes: 100, maxBytes: 100 });
    assert.equal(await readFile(marker, 'utf8'), 'alive'); await rm(marker); await rm(ready);
    const controller = new AbortController();
    const pending = assert.rejects(fixedProcess({}, command, { signal: controller.signal, deadline: Date.now() + 5000, requestBytes: 100, maxBytes: 100 }), /cancelled/);
    for (let attempt = 0; attempt < 100; attempt += 1) { if (await readFile(ready, 'utf8').catch(() => '') === 'ready') break; await delay(10); }
    assert.equal(await readFile(ready, 'utf8'), 'ready'); controller.abort(); await pending; await delay(400);
    await assert.rejects(readFile(marker), { code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('FAKE Lab process stages SAME snapshot once, limits concurrency, binds identity and refuses drift/capture', async () => {
  const root = await scratch();
  try {
    const lab = join(root, 'lab'); const inputRoot = join(root, 'input'); await mkdir(inputRoot); for (const folder of ['scripts', 'src', 'public/study']) await mkdir(join(lab, folder), { recursive: true });
    const paths = ['scripts/daily-input.mjs', 'scripts/massive-feed.mjs', 'package.json', 'pnpm-lock.yaml', 'scripts/agent-analysis.mjs', 'src/agent-analysis-contract.ts', 'public/study/daily-screens-v1.json'];
    const capabilities = { contract: 'lab-analysis/1', status: 'complete', pin: { fixture: true }, templates: [{ id: 'synthetic-template', configHash: hash, variants: [{ rvol: false, configHash: hash }, { rvol: true, configHash: 'b'.repeat(64) }] }], exports: { capture: { status: 'supported', profiles: ['fixture-profile'] } } };
    const sourceModule = new URL('../data/provenance.ts', import.meta.url).href;
    await writeFile(join(lab, paths[0]), `import{writeFile}from'node:fs/promises';import{join}from'node:path';import{contentDigest}from ${JSON.stringify(sourceModule)};export async function storeDailyInput(snapshot,root){const id=contentDigest(snapshot);await writeFile(join(root,'staged.json'),JSON.stringify(snapshot));return{id};}`);
    await writeFile(join(lab, paths[1]), 'export const synthetic=true;'); await writeFile(join(lab, paths[2]), '{"type":"module"}'); await writeFile(join(lab, paths[3]), 'synthetic-only'); await writeFile(join(lab, paths[6]), '{"synthetic":true}');
    await writeFile(join(lab, paths[5]), 'export const AGENT_LIMITS={requestBytes:16384,resultBytes:1048576};export const checkedAgentRequest=value=>value;');
    await writeFile(join(lab, paths[4]), `import{readFile}from'node:fs/promises';let raw='';for await(const chunk of process.stdin)raw+=chunk;const value=JSON.parse(raw);const capabilities=${JSON.stringify(capabilities)};const config=JSON.parse(await readFile(process.argv[3],'utf8'));console.log(JSON.stringify(value.command==='capabilities'?capabilities:{contract:'lab-analysis/1',pin:capabilities.pin,status:'no-hit',identity:{datasetId:value.datasetId,listingId:value.listingId,configHash:value.configHash},result:{zones:config.syntheticZones??{status:'unavailable',reason:'zones-not-configured'}}}));`);
    const files: Record<string, string> = {}; for (const path of paths) files[path] = createHash('sha256').update(await readFile(join(lab, path))).digest('hex'); const revision = '0'.repeat(40); const pin = { revision, files, digest: contentDigest({ revision, files }) };
    const configPath = join(root, 'config.json'); const config = JSON.stringify({ inputRoot }); await writeFile(configPath, config);
    const snapshot = { source: { provider: 'chartlang-lab' }, basis: { currency: 'USD', prices: 'split-only' }, selection: { ranked: [{ listingId: 'synthetic-listing', issuerId: 'synthetic-issuer' }] }, series: [{ listingId: 'synthetic-listing', bars: [] }] }; let collections = 0;
    const daily = new DailyResearchSession(async () => { collections += 1; return { id: contentDigest(snapshot), status: 'complete', snapshot, usage: { requests: 0, receivedBytes: 0, reservedBytes: 0, billedUsage: null }, release: pin.digest }; });
    const adapter = await createLabTools({ release: hash, root: lab, pin, configPath, configHash: createHash('sha256').update(config).digest('hex'), inputRoot, listingId: 'synthetic-listing', issuerId: 'synthetic-issuer', supervisor: isolation, daily, deadline: Date.now() + 10000, signal: new AbortController().signal });
    assert.deepEqual(adapter.commands, ['analyze', 'simulate']); const args = { listingId: 'synthetic-listing', templateId: 'synthetic-template', configHash: hash, timeframe: '1d', contextBars: 5 }; const signal = new AbortController().signal;
    const first = adapter.call('analyze', args, signal); await assert.rejects(adapter.call('simulate', args, signal), /lab_busy/); await first; await adapter.call('simulate', args, signal);
    assert.equal(collections, 1); assert.deepEqual(JSON.parse(await readFile(join(inputRoot, 'staged.json'), 'utf8')), snapshot);
    await assert.rejects(adapter.call('capture', { ...args, caseId: hash }, signal), /lab_arguments/); await assert.rejects(adapter.call('analyze', { ...args, listingId: 'other' }, signal), /lab_arguments/); await assert.rejects(adapter.call('analyze', { ...args, out: 'outside' }, signal), /lab_arguments/); assert.equal((await adapter.call('zones', {}, signal)).status, 'zones_unavailable');
    // The launcher preserves upstream optional projections; it neither verifies fake zones nor invents a command/strategy.
    for (const projection of [undefined, { status: 'ready', synthetic: true, lifecycle: [], touches: [], bounds: [] }, { status: 'unavailable', reason: 'zones-receipt-mismatch' }]) {
      const optionalConfig = JSON.stringify({ inputRoot, ...(projection ? { syntheticZones: projection, options: { zones: { enabled: true, receiptSha256: hash } } } : {}) });
      await writeFile(configPath, optionalConfig);
      const optional = await createLabTools({ release: hash, root: lab, pin, configPath, configHash: createHash('sha256').update(optionalConfig).digest('hex'), inputRoot, listingId: 'synthetic-listing', issuerId: 'synthetic-issuer', supervisor: isolation, daily, deadline: Date.now() + 10000, signal });
      assert.deepEqual(optional.commands, ['analyze', 'simulate']);
      for (const command of optional.commands) {
        const output = await optional.call(command, args, signal);
        assert.ok(output.result && typeof output.result === 'object');
        assert.deepEqual(Reflect.get(output.result, 'zones'), projection ?? { status: 'unavailable', reason: 'zones-not-configured' });
      }
    }
    assert.equal(collections, 1);
    const scopedConfig = JSON.stringify({ inputRoot, casesRoot: root, outputRoot: root, use: { synthetic: true }, privateRights: { synthetic: true }, approvals: [], confirmed: true }); await writeFile(configPath, scopedConfig);
    let authorized = true; let verified = 0;
    const scope = { caseId: hash, profile: 'fixture-profile', templateId: 'synthetic-template', configHash: hash, rvol: false, verify: async () => { verified += 1; if (!authorized) throw new Error('synthetic authority refused'); } };
    const scoped = await createLabTools({ release: hash, root: lab, pin, configPath, configHash: createHash('sha256').update(scopedConfig).digest('hex'), inputRoot, listingId: 'synthetic-listing', issuerId: 'synthetic-issuer', supervisor: isolation, daily, deadline: Date.now() + 10000, signal, capture: scope });
    assert.deepEqual(scoped.commands, ['analyze', 'simulate', 'capture']);
    const captureArgs = { ...args, caseId: hash, profile: 'fixture-profile', rvol: false };
    const scopedDomain = domainTools({ lab: scoped, provenance: async (_name, raw) => ({ data: raw, sources: [], manifest: { id: 'fixture-manifest', sha256: contentDigest(raw) } }) }, signal);
    const captureTool = scopedDomain.tools.find(tool => tool.name === 'lab_capture')!; assert.equal(Value.Check(captureTool.parameters, captureArgs), true); assert.equal(Value.Check(captureTool.parameters, { ...captureArgs, caseId: 'b'.repeat(64) }), false);
    await assert.rejects(scoped.call('capture', captureArgs, signal), /lab_capture_incomplete/); authorized = false; await assert.rejects(scoped.call('capture', captureArgs, signal), /capture_scope_unavailable/); assert.equal(verified, 3); assert.equal(collections, 1);
    authorized = true;
    scope.verify = async () => { await new Promise<void>(() => undefined); };
    const captureCancellation = new AbortController();
    const stuckCapture = assert.rejects(scoped.call('capture', captureArgs, captureCancellation.signal), /cancelled/);
    setTimeout(() => captureCancellation.abort(new Error('synthetic-secret-canary')), 30); await stuckCapture;
    const stuckDaily = new DailyResearchSession(() => new Promise(() => undefined));
    const stalled = await createLabTools({ release: hash, root: lab, pin, configPath, configHash: createHash('sha256').update(scopedConfig).digest('hex'), inputRoot, listingId: 'synthetic-listing', issuerId: 'synthetic-issuer', supervisor: isolation, daily: stuckDaily, deadline: Date.now() + 10000, signal });
    const dailyCancellation = new AbortController();
    const stuckStage = assert.rejects(stalled.call('analyze', args, dailyCancellation.signal), /cancelled/);
    setTimeout(() => dailyCancellation.abort(new Error('synthetic-secret-canary')), 30); await stuckStage;
    await writeFile(configPath, 'synthetic-config-drift'); await assert.rejects(adapter.call('analyze', args, signal), /lab_config_drift/);
    await writeFile(join(lab, paths[6]), '{"synthetic":"changed"}'); await assert.rejects(adapter.call('analyze', args, signal));
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('actual Lab source wiring reuses storage/request owner and fixed facade with frozen bundle pin', { skip: !process.env.LAB_SOURCE_ROOT }, async () => {
  const source = await readFile(new URL('./lab-tools.ts', import.meta.url), 'utf8');
  assert.match(source, /storage\.storeDailyInput\(snapshot\.snapshot, options\.inputRoot\)/); assert.match(source, /contract\.checkedAgentRequest\(request\)/); assert.match(source, /public\/study\/daily-screens-v1\.json/); assert.match(source, /args: \[join\(options.root, 'scripts\/agent-analysis.mjs'\), '--config', options.configPath\]/);
  if (!process.env.LAB_SOURCE_ROOT) throw new Error('LAB_SOURCE_ROOT required for actual API wiring test');
  const labContract = await import(new URL(`file://${process.env.LAB_SOURCE_ROOT}/src/agent-analysis-contract.ts`).href);
  assert.equal(typeof labContract.checkedAgentRequest, 'function'); assert.throws(() => labContract.checkedAgentRequest({ contract: 'lab-analysis/1', command: 'analyze', symbol: 'SYNTHETIC', script: 'bad' }));
  const storage = await import(new URL(`file://${process.env.LAB_SOURCE_ROOT}/scripts/daily-input.mjs`).href); assert.equal(typeof storage.storeDailyInput, 'function');
  const root = await scratch();
  try {
    const configPath = join(root, 'synthetic-config.json'); await writeFile(configPath, JSON.stringify({ inputRoot: root }));
    const receipt = await fixedProcess({ contract: 'lab-analysis/1', command: 'capabilities' }, { executable: process.execPath, args: [join(process.env.LAB_SOURCE_ROOT, 'scripts/agent-analysis.mjs'), '--config', configPath], cwd: process.env.LAB_SOURCE_ROOT }, { signal: new AbortController().signal, deadline: Date.now() + 20000, requestBytes: 16384, maxBytes: 1048576 });
    const actual = JSON.parse(receipt.stdout); assert.equal(receipt.code, 0, actual.reason); assert.equal(actual.status, 'complete'); assert.equal(actual.templates.length, 14); assert.equal(actual.templates[0].variants.length, 2); assert.equal(receipt.cleanup, 'group_exited');
    assert.deepEqual(labContract.checkedAgentRequest({ contract: 'lab-analysis/1', command: 'zones', pin: actual.pin, datasetId: hash, listingId: 'synthetic-listing', timeframe: '1d' }).command, 'zones');
  } finally { await rm(root, { recursive: true, force: true }); }
});
