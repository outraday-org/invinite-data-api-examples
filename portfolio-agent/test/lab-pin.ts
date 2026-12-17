import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { contentDigest } from '../src/data/provenance.ts';
import type { LabPin } from '../src/data/lab-input.ts';
/** Synthetic release identity over the actual local closure; never production release authority. */
export async function pinFor(root: string): Promise<LabPin> {
  const files: Record<string, string> = {};
  const visit = async (path: string) => {
    if (files[path]) return;
    const text = await readFile(join(root, path), 'utf8'); files[path] = createHash('sha256').update(text).digest('hex');
    if (/\.(?:ts|mjs|js)$/u.test(path)) for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)["'](\.[^"']+)["']/gu)) await visit(relative(root, resolve(root, dirname(path), match[1])).split(sep).join('/'));
  };
  for (const path of ['scripts/daily-input.mjs', 'scripts/massive-feed.mjs', 'package.json', 'pnpm-lock.yaml']) await visit(path);
  const revision = '0'.repeat(40); return { revision, files, digest: contentDigest({ revision, files }) };
}
