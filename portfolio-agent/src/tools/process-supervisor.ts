import { withinSignal } from '@invinite-examples/research-data/budget';
import { spawn } from 'node:child_process';
import { dirname, isAbsolute } from 'node:path';

export const PROCESS_LIMITS = Object.freeze({ wallMs: 120000, requestBytes: 16384, resultBytes: 1048576, graceMs: 150 });
const REFUSAL_REMEDIES: Readonly<Record<string, string>> = {
  data_arguments_invalid: 'Correct the public tool arguments; do not send normalized transport fields.',
  research_unavailable: 'Use verified existing evidence or explicit unavailable coverage; never invent support or retry charged/unknown reads automatically.',
  lab_arguments: 'Use the displayed listing, daily template/config and bound capture case/profile; no source, URL, output path or optimization input is accepted.',
  lab_busy: 'Wait for the current bounded Lab call; do not start parallel browser/encoder work.',
  capture_scope_unavailable: 'The trusted export scope is no longer current; keep numeric research and request no replacement export without fresh authorization.',
  tool_calls: 'This job exhausted its tool budget; stop and retain incomplete evidence rather than retrying.',
};
export class RunnerRefusal extends Error { readonly code: string; constructor(code: string) { const remedy = Object.hasOwn(REFUSAL_REMEDIES, code) ? REFUSAL_REMEDIES[code] : undefined; super(remedy ? `${code}: ${remedy}` : code); this.code = code; } }
export type Isolation = { verify: (scope: 'pi' | 'lab', signal: AbortSignal) => Promise<{ enforced: readonly string[]; expiresAt: number; release: string }> };
export const REQUIRED_CONTROLS = ['cpu', 'memory', 'pids', 'disk', 'files', 'concurrency', 'network', 'mounts', 'credentials'] as const;
/** Supplied by the trusted host supervisor, NEVER by the job/model/config JSON. */
export async function requireIsolation(supervisor: Isolation | undefined, scope: 'pi' | 'lab', signal: AbortSignal, expectedRelease?: string) {
  if (signal.aborted) throw new RunnerRefusal('cancelled');
  if (!supervisor || typeof supervisor.verify !== 'function') throw new RunnerRefusal('isolation_required');
  const scopeSignal = AbortSignal.any([signal, AbortSignal.timeout(PROCESS_LIMITS.wallMs)]);
  let receipt: Awaited<ReturnType<Isolation['verify']>>;
  try { receipt = await withinSignal(supervisor.verify(scope, scopeSignal), scopeSignal); }
  catch { throw new RunnerRefusal(scopeSignal.aborted ? signal.aborted ? 'cancelled' : 'deadline' : 'isolation_required'); }
  if (!receipt || !Array.isArray(receipt.enforced) || receipt.enforced.length > 16 || !receipt.enforced.every(control => typeof control === 'string') || !Number.isFinite(receipt.expiresAt) || receipt.expiresAt <= Date.now() || typeof receipt.release !== 'string' || !/^[a-f0-9]{64}$/u.test(receipt.release) || REQUIRED_CONTROLS.some(control => !receipt.enforced.includes(control))) throw new RunnerRefusal('isolation_required');
  if (expectedRelease !== undefined && (!/^[a-f0-9]{64}$/u.test(expectedRelease) || receipt.release !== expectedRelease)) throw new RunnerRefusal('release_mismatch');
  return receipt;
}
export const labEnvironment = () => ({ PATH: [dirname(process.execPath), '/usr/bin', '/bin', ...(process.platform === 'darwin' ? ['/opt/homebrew/bin'] : [])].join(':'), LANG: 'C.UTF-8', TZ: 'UTC' });
const groupExists = (pid: number) => { try { process.kill(-pid, 0); return true; } catch (error) { if (error && typeof error === 'object' && Reflect.get(error, 'code') === 'ESRCH') return false; throw new RunnerRefusal('descendant_check_failed'); } };
/** Fixed host-owned executable/argv, not exposed to tools. stderr is drained, never retained. */
export async function fixedProcess(input: unknown, command: { executable: string; args: readonly string[]; cwd: string }, options: { signal: AbortSignal; deadline: number; maxBytes: number; requestBytes: number; graceMs?: number }) {
  if (process.platform === 'win32' || !isAbsolute(command.executable) || !isAbsolute(command.cwd)) throw new RunnerRefusal('supervisor_unsupported');
  if (![options.deadline, options.maxBytes, options.requestBytes, options.graceMs ?? PROCESS_LIMITS.graceMs].every(Number.isSafeInteger) || options.maxBytes < 1 || options.maxBytes > PROCESS_LIMITS.resultBytes || options.requestBytes < 1 || options.requestBytes > PROCESS_LIMITS.requestBytes || (options.graceMs ?? PROCESS_LIMITS.graceMs) < 1 || (options.graceMs ?? PROCESS_LIMITS.graceMs) > 1000) throw new RunnerRefusal('process_limits');
  let encoded: string;
  try { const json = JSON.stringify(input); if (typeof json !== 'string') throw new RunnerRefusal('request_json'); encoded = json; }
  catch { throw new RunnerRefusal('request_json'); }
  if (Buffer.byteLength(encoded) > options.requestBytes) throw new RunnerRefusal('request_bytes');
  options.signal.throwIfAborted();
  if (options.deadline <= Date.now()) throw new RunnerRefusal('deadline');
  return new Promise<{ code: number | null; stdout: string; cleanup: 'group_exited' }>((accept, reject) => {
    const child = spawn(command.executable, [...command.args], { cwd: command.cwd, env: labEnvironment(), detached: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = []; let size = 0; let settled = false;
    const finish = async (failure?: string, code: number | null = null) => {
      if (settled) return; settled = true;
      clearTimeout(timer); options.signal.removeEventListener('abort', abort);
      try {
        if (child.pid && groupExists(child.pid)) {
          process.kill(-child.pid, 'SIGTERM');
          await new Promise(resolve => setTimeout(resolve, options.graceMs ?? PROCESS_LIMITS.graceMs));
          if (groupExists(child.pid)) { process.kill(-child.pid, 'SIGKILL'); await new Promise(resolve => setTimeout(resolve, 100)); }
          if (groupExists(child.pid)) throw new RunnerRefusal('descendants_unconfirmed');
        }
        if (failure) reject(new RunnerRefusal(failure));
        else accept({ code, stdout: Buffer.concat(chunks).toString('utf8'), cleanup: 'group_exited' });
      } catch (error) { reject(error instanceof RunnerRefusal ? error : new RunnerRefusal('descendants_unconfirmed')); }
    };
    const abort = () => { void finish('cancelled'); };
    const timer = setTimeout(() => { void finish('deadline'); }, Math.min(PROCESS_LIMITS.wallMs, options.deadline - Date.now()));
    options.signal.addEventListener('abort', abort, { once: true });
    if (options.signal.aborted) abort();
    child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size > options.maxBytes) void finish('result_bytes'); else chunks.push(chunk); });
    child.stderr.on('data', () => undefined);
    child.stdin.on('error', () => undefined);
    child.on('error', () => { void finish('process_failed'); });
    child.on('close', code => { void finish(undefined, code); });
    child.stdin.end(encoded);
  });
}
