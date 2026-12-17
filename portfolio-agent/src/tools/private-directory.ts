import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { RunnerRefusal } from './process-supervisor.ts';
/** A local prerequisite, NEVER a claim of OS sandboxing or separate service users. */
export async function privateDirectory(root: string) {
  if (!isAbsolute(root) || typeof process.getuid !== 'function') throw new RunnerRefusal('private_directory_required');
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(root) !== resolve(root) || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid()) throw new RunnerRefusal('private_directory_required');
  let parent = root;
  for (;;) {
    try { await lstat(join(parent, '.git')); throw new RunnerRefusal('private_directory_in_source'); }
    catch (error) { if (error instanceof RunnerRefusal || !error || typeof error !== 'object' || Reflect.get(error, 'code') !== 'ENOENT') throw error; }
    const next = resolve(parent, '..'); if (next === parent) break; parent = next;
  }
  return info;
}
