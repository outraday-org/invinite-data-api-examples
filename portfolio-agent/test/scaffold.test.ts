import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const within = (base: string, target: string) => {
  const pathPart = relative(base, target);
  return pathPart !== '..' && !pathPart.startsWith(`..${sep}`) && !isAbsolute(pathPart);
};
function publicIssues(packageRoot: string): string[] {
  const issues: string[] = [];
  const declared = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8')).dependencies ?? {};
  const sharedRoot = resolve(packageRoot, '..', 'research-data');
  const sharedDevelopment = (name: string, specifier: unknown) => {
    if (name !== '@invinite-examples/research-data' || specifier !== 'link:../research-data' || !existsSync(join(sharedRoot, 'package.json'))) return false;
    const sharedManifest = JSON.parse(readFileSync(join(sharedRoot, 'package.json'), 'utf8'));
    return sharedManifest.name === name && sharedManifest.version === '0.0.0' && sharedManifest.private === true;
  };
  const files: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (['node_modules', '.git'].includes(entry.name)) continue;
      const entryPath = resolve(folder, entry.name);
      if (entry.isSymbolicLink()) { issues.push('public symlink may cross private boundary'); continue; }
      if (entry.isDirectory()) walk(entryPath); else files.push(entryPath);
    }
  };
  walk(packageRoot);
  for (const path of files) {
    const local = relative(packageRoot, path).split(sep).join('/');
    if (/(?:^|\/)(?:\.env(?:\.[^/]*)?|secrets?|runtime|state|recordings?|memories|private)(?:\/|$)/i.test(local)
      || /(?:service-account[^/]*\.json|\.(?:pem|key|mp4|webm|mov|wav|parquet|arrow|csv)|\.(?:sqlite3?|db)(?:-(?:wal|shm|journal))?)$/i.test(local)
      || /(?:^|\/)(?:owner-decisions|editorial-policy|rights-register|voice)(?:\.|\/)/i.test(local)) issues.push(`private state/media path: ${local}`);
    if (local.startsWith('.github/workflows/')) issues.push('public workflow forbidden');
    if (!['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json', '.md', '.yaml', '.yml', '.txt'].includes(extname(path))) continue;
    const content = readFileSync(path, 'utf8');
    if (/\/Users\/|\/home\/|docs\.google\.com\/spreadsheets|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:sk-ant-|ghp_)[A-Za-z0-9_-]{20,}|invinite-marketing[\/\\]/.test(content)) issues.push(`private content reference: ${local}`);
    for (const imported of content.matchAll(/^\s*(?:import\s+(?:[^\n]+?\s+from\s+)?|export\s+[^\n]+?\s+from\s+)["']([^"']+)["']/gm)) {
      const specifier = imported[1];
      if (specifier.startsWith('node:')) continue;
      const dependency = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
      if (!specifier.startsWith('.') && typeof declared[dependency] === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(declared[dependency])) continue;
      if (sharedDevelopment(dependency, declared[dependency])) {
        const sharedManifest = JSON.parse(readFileSync(join(sharedRoot, 'package.json'), 'utf8'));
        const exportPath = sharedManifest.exports?.[`./${specifier.slice(dependency.length + 1)}`];
        if (typeof exportPath === 'string' && within(sharedRoot, resolve(sharedRoot, exportPath)) && existsSync(resolve(sharedRoot, exportPath))) continue;
      }
      const target = resolve(dirname(path), specifier);
      if (!specifier.startsWith('.') || !within(packageRoot, target) || !existsSync(target)) issues.push(`nonportable public import: ${local}`);
    }
    if (extname(path) === '.json') {
      const value: unknown = JSON.parse(content);
      const synthetic = typeof value === 'object' && value !== null && 'synthetic' in value && value.synthetic === true;
      if (local.startsWith('fixtures/') && !synthetic) issues.push(`fixture lacks synthetic marker: ${local}`);
      const inspect = (incoming: unknown) => {
        if (Array.isArray(incoming)) { for (const element of incoming) inspect(element); return; }
        if (typeof incoming !== 'object' || incoming === null) return;
        for (const [key, item] of Object.entries(incoming)) {
          if (/^(?:spreadsheetId|sheetId|sheetUrl|approverId|ownerId|accountId|xAccountId|blueskyDid|discordGuildId|discordChannelId|client_email|client_secret|private_key|access_token|refresh_token|app_password)$/i.test(key)) issues.push(`private identity/credential field: ${local}`);
          if (!synthetic && /^(?:bars|candles|ohlcv|positions|holdings)$/i.test(key)) issues.push(`non-synthetic operational data: ${local}`);
          inspect(item);
        }
      };
      inspect(value);
    }
  }
  const manifest: { private?: boolean; engines?: { node?: string }; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; exports?: Record<string, string> } = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
  if (manifest.private !== true) issues.push('package publication remains disabled');
  if (!existsSync(resolve(packageRoot, '.node-version')) || manifest.engines?.node !== readFileSync(resolve(packageRoot, '.node-version'), 'utf8').trim()) issues.push('Node pin mismatch');
  for (const [name, command] of Object.entries(manifest.scripts ?? {})) {
    if (/^(?:preinstall|install|postinstall|prepare|prepublishOnly|deploy|publish|start|schedule|activate)$/.test(name)
      || /(?:\b(?:curl|ssh|wrangler|flyctl)\b|\.\.\/|\.env|(?:file|link):)/.test(command)) issues.push(`public activation/nonportable script: ${name}`);
  }
  for (const [name, specifier] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(specifier) && !sharedDevelopment(name, specifier)) issues.push('unpinned/nonportable public dependency');
  }
  if (sharedDevelopment('@invinite-examples/research-data', declared['@invinite-examples/research-data'])) issues.push(...publicIssues(sharedRoot));
  for (const [exportName, target] of Object.entries(manifest.exports ?? {})) {
    if (!exportName.startsWith('./') || !target.startsWith('./') || !within(packageRoot, resolve(packageRoot, target)) || !existsSync(resolve(packageRoot, target))) issues.push(`public export escapes/is missing: ${exportName}`);
  }
  return issues;
}
function fixture() {
  const folder = mkdtempSync(join(tmpdir(), 'public-portfolio-boundary-'));
  const put = (name: string, text: string) => {
    const target = join(folder, name); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, text);
  };
  put('.node-version', '24.19.0\n');
  put('package.json', JSON.stringify({ private: true, engines: { node: '24.19.0' }, scripts: { test: 'node --test test/*.test.ts' } }));
  return { folder, put, cleanup: () => rmSync(folder, { recursive: true, force: true }) };
}

test('public package privacy and portability hold as it grows beyond the scaffold', () => {
  assert.deepEqual(publicIssues(root), []);
});
test('new public contract source and synthetic fixtures need no frozen filename roster', () => {
  const context = fixture(); try {
    context.put('src/contracts/new-contract.ts', 'export const version = 1;');
    context.put('fixtures/new-case.json', JSON.stringify({ synthetic: true, bars: [{ close: 1 }], positions: [] }));
    context.put('package.json', JSON.stringify({ private: true, engines: { node: '24.19.0' }, exports: { './policy': './src/contracts/new-contract.ts' }, scripts: { test: 'node --test test/*.test.ts', 'policy:check': 'node src/contracts/new-contract.ts' } }));
    assert.deepEqual(publicIssues(context.folder), []);
  } finally { context.cleanup(); }
});
const forbidden = [
  ['private path', '.env.private', 'placeholder', 'private state/media path'],
  ['Sheet reference', 'README.md', ['https://docs.google.com', '/spreadsheets/d/example'].join(''), 'private content reference'],
  ['credential value', 'src/leak.ts', `const token = '${['ghp_', 'x'.repeat(40)].join('')}';`, 'private content reference'],
  ['private identity', 'strategy/policy.json', JSON.stringify({ ownerId: 'not-public' }), 'private identity/credential field'],
  ['unmarked fixture', 'fixtures/real.json', JSON.stringify({ bars: [{ close: 4 }] }), 'fixture lacks synthetic marker'],
  ['raw operational data', 'data/prices.json', JSON.stringify({ candles: [{ close: 4 }] }), 'non-synthetic operational data'],
  ['licensed CSV', 'data/prices.csv', 'time,close\n0,4', 'private state/media path'],
  ['SQLite database', 'data/journal.sqlite', 'synthetic', 'private state/media path'],
  ['SQLite WAL', 'data/journal.sqlite-wal', 'synthetic', 'private state/media path'],
  ['escaped import', 'src/leak.ts', "import x from '../../private/source.ts';", 'nonportable public import'],
  ['activation hook', 'package.json', JSON.stringify({ private: true, engines: { node: '24.19.0' }, scripts: { deploy: 'node server.ts' } }), 'public activation/nonportable script'],
  ['unversioned sibling dependency', 'package.json', JSON.stringify({ private: true, engines: { node: '24.19.0' }, dependencies: { private: 'link:../private' } }), 'unpinned/nonportable public dependency'],
] as const;
for (const [label, path, content, expected] of forbidden) {
  test(`rejects ${label} regardless of filename roster`, () => {
    const context = fixture(); try {
      context.put(path, content);
      assert.ok(publicIssues(context.folder).some(issue => issue.includes(expected)), expected);
    } finally { context.cleanup(); }
  });
}
test('public symlinks are rejected without following their content', () => {
  const context = fixture(); try {
    symlinkSync('../private-missing', join(context.folder, 'link'));
    assert.ok(publicIssues(context.folder).includes('public symlink may cross private boundary'));
  } finally { context.cleanup(); }
});
test('reviewed shared development package is scanned recursively and only its real exports may be imported', () => {
  const context = fixture();
  try {
    context.put('portfolio-agent/.node-version', '24.19.0\n');
    context.put('portfolio-agent/package.json', JSON.stringify({ private: true, engines: { node: '24.19.0' }, dependencies: { '@invinite-examples/research-data': 'link:../research-data' } }));
    context.put('research-data/.node-version', '24.19.0\n');
    context.put('research-data/package.json', JSON.stringify({ name: '@invinite-examples/research-data', version: '0.0.0', private: true, engines: { node: '24.19.0' }, exports: { './budget': './src/budget.ts' } }));
    context.put('research-data/src/budget.ts', 'export const limit = 1;');
    context.put('portfolio-agent/src/read.ts', "import { limit } from '@invinite-examples/research-data/budget';");
    assert.deepEqual(publicIssues(join(context.folder, 'portfolio-agent')), []);
    context.put('portfolio-agent/src/read.ts', "import { limit } from '@invinite-examples/research-data/internal';");
    assert.ok(publicIssues(join(context.folder, 'portfolio-agent')).some(issue => issue.includes('nonportable public import')));
    context.put('portfolio-agent/src/read.ts', "import { limit } from '@invinite-examples/research-data/budget';");
    context.put('research-data/.env', 'synthetic');
    assert.ok(publicIssues(join(context.folder, 'portfolio-agent')).some(issue => issue.includes('private state/media path')));
  } finally { context.cleanup(); }
});
test('original snapshot fixture remains explicitly invented and bounded', () => {
  const snapshot = JSON.parse(readFileSync(resolve(root, 'fixtures/synthetic-snapshot.json'), 'utf8'));
  assert.equal(snapshot.synthetic, true);
  assert.deepEqual(Object.keys(snapshot).sort(), ['cash', 'currency', 'positions', 'purpose', 'synthetic', 'watch']);
  assert.deepEqual(snapshot.positions, [{ symbol: 'SYNTHETIC_EXAMPLE', quantity: 1, illustrativeValue: 5 }]);
  assert.deepEqual(snapshot.watch, []);
});
