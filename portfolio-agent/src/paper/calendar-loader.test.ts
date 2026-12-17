import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as pricing from './price-rule.ts';
import { loadPaperCalendarValidator } from './calendar-loader.ts';
import { pinFor } from '../../test/lab-pin.ts';
import { contentDigest } from '../data/provenance.ts';

test('pure pricing does not reexport or reach the host computed-import calendar loader', async () => {
  assert.equal(Object.hasOwn(pricing, 'loadPaperCalendarValidator'), false);
  const source = await readFile(new URL('./price-rule.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\s*\(|calendar-loader|verifyLabPin|pathToFileURL/u);
  const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.exports['./paper/calendar-loader'], './src/paper/calendar-loader.ts');
});
test('separate actual Lab calendar loader preserves pin-drift and missing-calendar-closure refusals', async () => {
  const root = process.env.LAB_SOURCE_ROOT; assert.ok(root, 'LAB_SOURCE_ROOT required');
  const pin = await pinFor(root); const normalize = await loadPaperCalendarValidator(root, pin); assert.equal(typeof normalize, 'function');
  const tampered = structuredClone(pin); tampered.files['src/daily-data.ts'] = 'f'.repeat(64); tampered.digest = contentDigest({ revision: tampered.revision, files: tampered.files });
  await assert.rejects(loadPaperCalendarValidator(root, tampered), { code: 'lab_pin_drift' });
  const missing = structuredClone(pin); delete missing.files['src/daily-data.ts']; missing.digest = contentDigest({ revision: missing.revision, files: missing.files });
  // Existing full-closure verifier may reject before the loader's own presence check.
  await assert.rejects(loadPaperCalendarValidator(root, missing), error => error instanceof Error && 'code' in error && ['lab_pin_closure', 'calendar_validator_unpinned'].includes(String(error.code)));
});
