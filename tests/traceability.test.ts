import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkTraceability, loadRegistry, type Registry } from '../scripts/traceability/registry.ts';
import { scanSource, scanTests } from '../scripts/traceability/tags.ts';

// @req JIG-ING-03
test('the tag gate reports untagged tests, unknown tags, malformed ids and untested high-risk requirements', async () => {
  const registry: Registry = {
    version: 1,
    riskClasses: { high: 'h', medium: 'm', low: 'l' },
    requirements: [
      { id: 'JIG-FR-01', group: 'feature', title: 'A', statement: 's', clauses: ['c'], risk: 'high', rationale: 'r' },
      { id: 'JIG-FR-02', group: 'feature', title: 'B', statement: 's', clauses: ['c'], risk: 'high', rationale: 'r' },
      { id: 'FR-03', group: 'feature', title: 'C', statement: 's', clauses: ['c'], risk: 'low', rationale: 'r' },
    ],
  };
  const ts = scanSource(
    't.test.ts',
    "// @req JIG-FR-01\ntest('tagged', () => {});\ntest('untagged', () => {});\n// @req JIG-FR-99\ntest('unknown', () => {});\n",
  );
  const problems = checkTraceability(registry, ts);
  assert.ok(
    problems.some(p => p.includes('"untagged" has no // @req tag')),
    problems.join('\n'),
  );
  assert.ok(problems.some(p => p.includes('unknown requirement tag JIG-FR-99')));
  assert.ok(problems.some(p => p.includes('malformed id FR-03')));
  assert.ok(problems.some(p => p.includes('JIG-FR-02 (B) is high risk and has no test')));
  const real = await loadRegistry(process.cwd());
  assert.ok(real.requirements.length >= 3);
});

// @req JIG-ING-03
test('high-risk coverage requires an enabled test from the suites npm runs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'jig-trace-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const folder = join(root, 'packages', 'new-module', 'test');
  await mkdir(folder, { recursive: true });
  const registry = await loadRegistry(process.cwd());
  registry.requirements = registry.requirements.filter(r => r.id === 'JIG-FR-01');
  const path = join(folder, 'coverage.test.ts');
  const disabled = [
    "test.skip('skipped', () => {});",
    "test.todo('later');",
    "test('placeholder');",
    "test('options only', {});",
    "test('deferred', { todo: true }, () => {});",
    "test('empty reason', { skip: '' }, () => {});",
  ]
    .map(text => '// @req JIG-FR-01\n' + text)
    .join('\n');
  await writeFile(path, disabled);
  const skipped = await scanTests(root);
  assert.equal(skipped.length, 6);
  assert.ok(skipped.every(t => t.skip));
  assert.match(checkTraceability(registry, skipped).join('\n'), /JIG-FR-01 .*high risk/);
  await writeFile(path, disabled + "\n// @req JIG-FR-01\ntest('executed', { skip: false }, () => {});");
  assert.deepEqual(checkTraceability(registry, await scanTests(root)), []);
  const anonymous = scanSource('suite.test.ts', 'test(() => {});');
  assert.ok(checkTraceability(registry, anonymous).some(message => message.includes('has no // @req tag')));
});

// @req JIG-ING-02
test('package.json pins exact dependency versions without caret or tilde ranges', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const all = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) } as Record<string, string>;
  for (const [name, version] of Object.entries(all)) {
    assert.doesNotMatch(version, /^[\^~]/, `${name} must use an exact pinned version, got ${version}`);
  }
});
