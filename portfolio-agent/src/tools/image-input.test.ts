import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { imageInput, NUMERIC_ONLY } from './image-input.ts';
import { hash } from '../../test/runner-fixture.ts';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=', 'base64');
test('genuine Pi image part contains exact PNG bytes and digest/manifest witness, not a pathname', async () => {
  if (!process.env.TEST_TMP_ROOT) throw new Error('TEST_TMP_ROOT required'); const root = await mkdtemp(join(process.env.TEST_TMP_ROOT, 'image-fixture-'));
  try {
    await writeFile(join(root, 'verified.png'), png);
    const receipt = { reference: 'verified.png', sha256: createHash('sha256').update(png).digest('hex'), bytes: png.length, width: 1, height: 1, manifestHash: hash, decoded: true as const };
    const output = await imageInput(root, receipt, 'passed', true);
    assert.deepEqual(output.images, [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }]); assert.equal(output.witness?.sha256, receipt.sha256); assert.equal(JSON.stringify(output.images).includes(root), false);
    await assert.rejects(imageInput(root, { ...receipt, sha256: hash }, 'passed', true), /image_invalid/);
    await symlink(join(root, 'verified.png'), join(root, 'link.png')); await assert.rejects(imageInput(root, { ...receipt, reference: 'link.png' }, 'passed', true), /image_invalid/);
    await assert.rejects(imageInput(root, { ...receipt, reference: '../outside.png' }, 'passed', true), /image_invalid/);
    const numeric = await imageInput(root, receipt, 'unchecked', false); assert.equal(numeric.note, NUMERIC_ONLY); assert.deepEqual(numeric.images, []); assert.equal(numeric.witness, null);
    await assert.rejects(imageInput(root, receipt, 'unchecked', true), /vision_blocked/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
