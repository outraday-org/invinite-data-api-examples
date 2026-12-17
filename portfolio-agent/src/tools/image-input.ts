import { privateDirectory } from './private-directory.ts';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { ImageContent } from '@earendil-works/pi-ai';
import { RunnerRefusal } from './process-supervisor.ts';
export const NUMERIC_ONLY = 'Numeric-only analysis: no image was delivered to the model; visual shapes, labels and readability were not inspected.';
export type ImageReceipt = { reference: string; sha256: string; bytes: number; width: number; height: number; manifestHash: string; decoded: true };
/** Receipt comes from the trusted Lab capture verifier, never a model pathname. */
export async function imageInput(root: string, receipt: ImageReceipt, capability: 'passed' | 'failed' | 'unchecked', required: boolean) {
  if (capability !== 'passed') {
    if (required) throw new RunnerRefusal('vision_blocked');
    return { images: [], witness: null, note: NUMERIC_ONLY };
  }
  await privateDirectory(root);
  if (receipt.decoded !== true || !/^[a-f0-9]{64}$/u.test(receipt.manifestHash) || !/^[a-f0-9]{64}$/u.test(receipt.sha256) || !Number.isSafeInteger(receipt.bytes) || receipt.bytes < 24 || receipt.bytes > 4 * 1024 * 1024 || !receipt.reference || receipt.reference.split(/[\\/]/u).some(part => !part || part === '.' || part === '..') || isAbsolute(receipt.reference)) throw new RunnerRefusal('image_invalid');
  let path = root;
  for (const part of receipt.reference.split('/')) { path = join(path, part); if ((await lstat(path)).isSymbolicLink()) throw new RunnerRefusal('image_invalid'); }
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size !== receipt.bytes || await realpath(path) !== path) throw new RunnerRefusal('image_invalid');
  const bytes = await readFile(path);
  if (createHash('sha256').update(bytes).digest('hex') !== receipt.sha256 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.subarray(12, 16).toString() !== 'IHDR' || bytes.readUInt32BE(16) !== receipt.width || bytes.readUInt32BE(20) !== receipt.height || receipt.width < 1 || receipt.height < 1 || receipt.width > 4000 || receipt.height > 4000) throw new RunnerRefusal('image_invalid');
  const part: ImageContent = { type: 'image', data: bytes.toString('base64'), mimeType: 'image/png' };
  return { images: [part], witness: { reference: { id: receipt.sha256, sha256: receipt.sha256 }, mediaType: 'image/png' as const, sha256: receipt.sha256, manifestHash: receipt.manifestHash, bytes: receipt.bytes, delivery: 'pi-image-part' as const }, note: 'Image and numerical evidence share the verified manifest; attachment is not proof of correct visual interpretation.' };
}
