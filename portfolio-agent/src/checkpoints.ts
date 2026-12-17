import { privateDirectory } from './tools/private-directory.ts';
import { lstat, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, record } from './policy.ts';
import { PACKET_LIMITS, parsePacket, type ResearchResult } from './contracts.ts';
import { RunnerRefusal } from './tools/process-supervisor.ts';
import type { Checkpoint } from './runner.ts';
const CHECKPOINT_BYTES = PACKET_LIMITS.bytes * 2 + 4096; // packet + bounded witness + fixed identity envelope
/** Durable job checkpoints only. Thesis authority remains the ResearchStore service. */
export async function fileCheckpoints(root: string): Promise<Checkpoint> {
  const info = await privateDirectory(root);
  const leases = new Map<string, string>();
  const directory = (id: string) => { if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u.test(id)) throw new RunnerRefusal('checkpoint_identity'); return join(root, id); };
  const read = async (path: string) => { const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== info.uid || (stat.mode & 0o777) !== 0o600 || stat.size > CHECKPOINT_BYTES) throw new RunnerRefusal('checkpoint_file'); try { return JSON.parse(await readFile(path, 'utf8')); } catch { throw new RunnerRefusal('checkpoint_file'); } };
  const syncDir = async (path: string) => { const handle = await open(path, 'r'); try { await handle.sync(); } finally { await handle.close(); } };
  const write = async (folder: string, value: unknown) => { const encoded = JSON.stringify(value); if (typeof encoded !== 'string' || Buffer.byteLength(encoded) > CHECKPOINT_BYTES) throw new RunnerRefusal('checkpoint_bytes'); const path = join(folder, 'next.json'); const handle = await open(path, 'wx', 0o600); try { await handle.writeFile(encoded); await handle.sync(); } finally { await handle.close(); } await rename(path, join(folder, 'checkpoint.json')); await syncDir(folder); };
  return {
    async begin(jobId, requestDigest) {
      if (!/^[a-f0-9]{64}$/u.test(requestDigest)) throw new RunnerRefusal('checkpoint_identity');
      const folder = directory(jobId);
      try { await mkdir(folder, { mode: 0o700 }); await syncDir(root); } catch (error) { if (!error || typeof error !== 'object' || Reflect.get(error, 'code') !== 'EEXIST') throw error; }
      const stat = await lstat(folder);
      if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== info.uid || (stat.mode & 0o777) !== 0o700) throw new RunnerRefusal('checkpoint_root');
      const lock = await open(join(folder, 'running'), 'wx', 0o600).catch(() => { throw new RunnerRefusal('job_locked_recovery_required'); }); await lock.sync(); await lock.close(); await syncDir(folder);
      try {
        let prior: unknown;
        try { prior = await read(join(folder, 'checkpoint.json')); } catch (error) { if (!error || typeof error !== 'object' || Reflect.get(error, 'code') !== 'ENOENT') throw error; }
        if (prior !== undefined) {
          if (!record(prior) || prior.requestDigest !== requestDigest) throw new RunnerRefusal('checkpoint_conflict');
          if (prior.status === 'complete') { const packet = parsePacket(canonicalJson(prior.packet)); if (packet.kind !== 'result') throw new RunnerRefusal('checkpoint_invalid'); await rm(join(folder, 'running')); await syncDir(folder); return { status: 'complete', packet }; }
        }
        await write(folder, { requestDigest, status: 'running' }); leases.set(jobId, requestDigest); return { status: 'started' };
      } catch (error) { await rm(join(folder, 'running')); throw error; }
    },
    async complete(jobId, packet: ResearchResult, witness) {
      const checked = parsePacket(canonicalJson(packet));
      if (checked.kind !== 'result' || checked.jobId !== jobId) throw new RunnerRefusal('checkpoint_packet');
      const requestDigest = leases.get(jobId); if (!requestDigest) throw new RunnerRefusal('checkpoint_lease');
      await write(directory(jobId), { requestDigest, status: 'complete', packet: checked, witness: JSON.parse(canonicalJson(witness)) });
      await rm(join(directory(jobId), 'running')); await syncDir(directory(jobId)); leases.delete(jobId);
    },
    async incomplete(jobId, code, witness: unknown = null) {
      // A failure AFTER durable completion (for example lock cleanup) must never
      // erase the packet and invite another model run/commit.
      const prior: unknown = await read(join(directory(jobId), 'checkpoint.json'));
      if (record(prior) && prior.status === 'complete') return;
      const requestDigest = leases.get(jobId); if (!requestDigest || !/^[a-z_]{1,64}$/u.test(code)) throw new RunnerRefusal('checkpoint_lease');
      await write(directory(jobId), { requestDigest, status: 'incomplete', code, witness: JSON.parse(canonicalJson(witness)), artifacts: 'incomplete-not-publishable' });
      await rm(join(directory(jobId), 'running')); await syncDir(directory(jobId)); leases.delete(jobId);
    },
  };
}
