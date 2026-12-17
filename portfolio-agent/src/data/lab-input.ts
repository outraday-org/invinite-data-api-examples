import { createHash } from 'node:crypto';
import { readFile, lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DataRefusal, type ReadLimits } from '@invinite-examples/research-data/budget';
import { contentDigest, requireRights, type Rights } from './provenance.ts';
import { record } from '@invinite-examples/research-data/filing-contract';
export type LabPin = { revision: string; files: Record<string, string>; digest: string };
/** Trusted release configuration, never model input. Pins the entire local JS/TS import closure. */
export async function verifyLabPin(root: string, pin: LabPin) {
  if (!pin || !record(pin.files) || !isAbsolute(root) || !/^[a-f0-9]{40}$/u.test(pin.revision) || Object.keys(pin.files).length < 4 || Object.keys(pin.files).length > 1000 || contentDigest({ revision: pin.revision, files: pin.files }) !== pin.digest || await realpath(root) !== resolve(root)) throw new DataRefusal('lab_pin');
  for (const required of ['scripts/daily-input.mjs', 'scripts/massive-feed.mjs', 'package.json', 'pnpm-lock.yaml']) if (!pin.files[required]) throw new DataRefusal('lab_pin');
  for (const [path, expected] of Object.entries(pin.files)) {
    if (isAbsolute(path) || path.split('/').some(part => part === '..' || part === '' || part.startsWith('.')) || !/^[a-f0-9]{64}$/u.test(expected)) throw new DataRefusal('lab_pin');
    const absolute = join(root, path); const stat = await lstat(absolute);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024 || await realpath(absolute) !== absolute) throw new DataRefusal('lab_pin');
    const bytes = await readFile(absolute);
    if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new DataRefusal('lab_pin_drift');
    if (/\.(?:ts|mjs|js)$/u.test(path)) {
      const imports = [...bytes.toString('utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)["'](\.[^"']+)["']/gu)];
      for (const imported of imports) {
        const target = relative(root, resolve(dirname(absolute), imported[1])).split(sep).join('/');
        if (!pin.files[target]) throw new DataRefusal('lab_pin_closure');
      }
    }
  }
}
export type ProcessReceipt = { code: number | null; stdout: string; stderr: string };
/** Exit2 is a valid partial snapshot, not an absent/malformed receipt. Never echo stderr. */
export function labReceipt(receipt: ProcessReceipt) {
  if (receipt.code !== 0 && receipt.code !== 2) {
    let code = 'transport_unclassified';
    try { const error = record(JSON.parse(receipt.stdout)); if (typeof error?.refusal === 'string' && ['quota', 'rate_limit', 'authentication', 'entitlement', 'timeout', 'deadline', 'cancelled', 'read_budget', 'response_size'].includes(error.refusal)) code = error.refusal; } catch { /* Untrusted provider output is deliberately not relayed. */ }
    throw new DataRefusal(code);
  }
  let output: Record<string, unknown> | undefined;
  try { output = record(JSON.parse(receipt.stdout)); } catch { throw new DataRefusal('lab_response'); }
  const status = receipt.code === 0 ? 'complete' : 'partial';
  if (!output || output.status !== status || typeof output.id !== 'string' || !/^[a-f0-9]{64}$/u.test(output.id)) throw new DataRefusal('lab_response');
  return { id: output.id, status, snapshot: output.snapshot, usage: output.usage };
}
/** A fixed script, no shell; cancellation kills the process even if a provider ignores AbortSignal. */
export async function runLabProcess(input: unknown, options: { signal: AbortSignal; deadline: number; maxBytes: number; env: NodeJS.ProcessEnv; worker?: URL }) : Promise<ProcessReceipt> {
  if (options.signal.aborted) throw new DataRefusal('cancelled');
  const remaining = options.deadline - Date.now();
  if (remaining <= 0 || !Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1 || options.maxBytes > 192 * 1024 * 1024) throw new DataRefusal('deadline');
  const worker = options.worker ?? new URL('./lab-worker.mjs', import.meta.url);
  return new Promise((accept, reject) => {
    const processGroup = process.platform !== 'win32';
    const child = spawn(process.execPath, [fileURLToPath(worker)], { env: options.env, cwd: dirname(fileURLToPath(worker)), detached: processGroup, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    const chunks: Buffer[] = []; let size = 0; let settled = false;
    const kill = () => {
      try { if (processGroup && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); }
      catch { child.kill('SIGKILL'); }
    };
    const stop = (code: string) => { if (settled) return; settled = true; kill(); clearTimeout(timer); options.signal.removeEventListener('abort', abort); reject(new DataRefusal(code)); };
    const abort = () => stop('cancelled');
    const timer = setTimeout(() => stop('deadline'), remaining);
    options.signal.addEventListener('abort', abort, { once: true });
    if (options.signal.aborted) abort();
    child.stdout.on('data', (chunk: Buffer) => { size += chunk.byteLength; if (size > options.maxBytes) stop('response_size'); else chunks.push(chunk); });
    // Drain but never retain stderr, including provider URLs/credentials or terminal control text.
    child.stderr.on('data', () => undefined);
    child.on('error', () => stop('transport_unclassified'));
    child.stdin.on('error', () => undefined);
    child.on('close', code => { if (settled) return; settled = true; clearTimeout(timer); options.signal.removeEventListener('abort', abort); accept({ code, stdout: Buffer.concat(chunks).toString('utf8'), stderr: '' }); });
    child.stdin.end(JSON.stringify(input));
  });
}
export async function collectLabDaily(options: { root: string; pin: LabPin; input: unknown; labRights: unknown; rights: Rights; limits: ReadLimits; signal: AbortSignal; key: string; synthetic?: boolean }) {
  requireRights(options.rights, 'massive', new Date().toISOString());
  await verifyLabPin(options.root, options.pin);
  const receipt = await runLabProcess({ root: options.root, pin: options.pin, input: options.input, rights: options.labRights, limits: options.limits, synthetic: options.synthetic === true }, {
    signal: options.signal, deadline: options.limits.deadline, maxBytes: 192 * 1024 * 1024,
    env: { PATH: dirname(process.execPath), MASSIVE_API_KEY: options.key },
  });
  const output = labReceipt(receipt); const snapshot = record(output.snapshot); const usage = record(output.usage);
  if (!snapshot || contentDigest(snapshot) !== output.id || snapshot.status !== output.status || !usage || usage.billedUsage !== null || !Number.isSafeInteger(usage.requests) || Number(usage.requests) < 0 || Number(usage.requests) > options.limits.requests || !Number.isSafeInteger(usage.receivedBytes) || Number(usage.receivedBytes) < 0 || Number(usage.receivedBytes) > options.limits.bytes || usage.reservedBytes !== usage.receivedBytes) throw new DataRefusal('lab_snapshot_digest');
  freezeSnapshot(snapshot);
  return Object.freeze({ id: output.id, status: output.status, snapshot, usage: { requests: Number(usage.requests), receivedBytes: Number(usage.receivedBytes), reservedBytes: Number(usage.reservedBytes), billedUsage: null }, release: options.pin.digest });
}
function freezeSnapshot(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeSnapshot(child);
  Object.freeze(value);
}
/** One collector attempt per trusted research job, shared by every company/listing request. */
export class DailyResearchSession {
  readonly #load: () => ReturnType<typeof collectLabDaily>;
  #pending: ReturnType<typeof collectLabDaily> | undefined;
  constructor(load: () => ReturnType<typeof collectLabDaily>) { this.#load = load; }
  snapshot() {
    this.#pending ??= Promise.resolve().then(this.#load).then(result => {
      if (contentDigest(result.snapshot) !== result.id) throw new DataRefusal('lab_snapshot_digest');
      freezeSnapshot(result.snapshot); return Object.freeze(result);
    });
    return this.#pending;
  }
  async listing(listingId: string, issuerId: string) { return selectDailyListing((await this.snapshot()).snapshot, listingId, issuerId); }
}
/** Select from the SAME frozen universe snapshot; a second class never borrows another listing's price. */
export function selectDailyListing(snapshot: Record<string, unknown>, listingId: string, issuerId: string) {
  const selection = record(snapshot.selection); const source = record(snapshot.source); const basis = record(snapshot.basis);
  if (!selection || !Array.isArray(selection.ranked) || !Array.isArray(snapshot.series) || !['massive', 'chartlang-lab'].includes(String(source?.provider)) || basis?.currency !== 'USD' || basis.prices !== 'split-only') throw new DataRefusal('lab_snapshot_basis');
  const listing = selection.ranked.map(record).find(row => row?.listingId === listingId);
  if (!listing || listing.issuerId !== issuerId) throw new DataRefusal('supplemental_listing_unsupported');
  const series = snapshot.series.map(record).find(row => row?.listingId === listingId);
  if (!series || !Array.isArray(series.bars)) throw new DataRefusal('not_covered');
  return { listing: { ...listing }, series, calendar: snapshot.calendar, request: snapshot.request, basis, source, datasetHash: contentDigest(snapshot), historicalVintageReconstructed: false };
}
