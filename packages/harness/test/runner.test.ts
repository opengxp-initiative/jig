import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Repository, runTest } from '../src/index.ts';
import { execute, fixtureEnvironment, runtime } from '../src/runner.ts';

// @req JIG-FR-12 JIG-INV-12
test('the offline job restricts test children and refuses linked fixtures or invalid profiles', t => {
  const previous = process.env.JIG_OFFLINE_JOB;
  const dir = mkdtempSync(join(tmpdir(), 'jig-restricted-'));
  t.after(() => {
    if (previous === undefined) delete process.env.JIG_OFFLINE_JOB;
    else process.env.JIG_OFFLINE_JOB = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.JIG_OFFLINE_JOB = '0';
  assert.throws(() => fixtureEnvironment(dir), /Invalid offline/);
  process.env.JIG_OFFLINE_JOB = '1';
  assert.equal(runtime(false).tools.profile, 'restricted-fixture-v1');
  const file = 'permissions.test.ts';
  writeFileSync(
    join(dir, file),
    `
    import { test } from 'node:test';
    import assert from 'node:assert/strict';
    import { readFileSync, writeFileSync } from 'node:fs';
    import { execFileSync } from 'node:child_process';
    test('guard active', () => {
      assert.equal(process.env.GXP_INK_BIN, undefined);
      assert.throws(() => writeFileSync('attempt', 'x'), { code: 'ERR_ACCESS_DENIED' });
      assert.throws(() => readFileSync('../outside'), { code: 'ERR_ACCESS_DENIED' });
      assert.throws(() => execFileSync(process.execPath, ['-v']), { code: 'ERR_ACCESS_DENIED' });
    });
  `,
  );
  const result = execute(dir, file, false);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout)[0].name, 'guard active');
  symlinkSync(file, join(dir, 'link'));
  assert.throws(() => execute(dir, file, false), /Unsafe fixture/);
});

// @req JIG-FR-12 JIG-INV-11
test('local runner identity covers all bytes of the installed executable', async () => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(process.execPath)) hash.update(chunk);
  assert.equal(runtime(false).image, 'sha256:' + hash.digest('hex'));
});

// @req JIG-INV-02 JIG-FR-06 JIG-INV-16
test('only executed Node tests can satisfy the unit check', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jig-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = new Repository(dir);
  repo.git('init', '-b', 'main');
  const examples = {
    empty: '',
    suite: 'describe("suite", () => {});',
    skip: 'test("skipped", { skip: "" }, () => {});',
    todo: 'test("pending", { todo: "" }, () => {});',
    mixed: 'test("runs", () => {}); test("deferred", { skip: "" }, () => {});',
    executed: 'describe("suite", () => test("runs", () => {}));',
    assertion: 'describe("suite", () => test("runs", () => assert.fail("red")));',
    hook: 'describe("suite", () => {after(() => assert.fail("hook")); test("runs", () => assert.fail("red"));});',
  };
  const imports = 'import { test, describe, after } from "node:test"; import assert from "node:assert/strict";\n';
  for (const [name, source] of Object.entries(examples)) writeFileSync(join(dir, name + '.test.ts'), imports + source);
  repo.git('add', '--', '.');
  repo.git('-c', 'user.name=Jig', '-c', 'user.email=test@example.invalid', 'commit', '--no-gpg-sign', '-m', 'Tests');
  const head = repo.resolve('HEAD');
  const run = (name: keyof typeof examples) => runTest(repo, head, name + '.test.ts', 'unit');
  for (const name of ['empty', 'suite', 'skip', 'todo', 'mixed'] as const) {
    const receipt = run(name);
    assert.equal(receipt.exitCode, 0, name);
    assert.equal(receipt.result, 'unavailable', name);
  }
  const completed = run('executed');
  assert.equal(completed.result, 'pass');
  assert.deepEqual(completed.tests, [{ name: 'runs', skipped: false, outcome: 'pass' }]);
  const failed = run('assertion');
  assert.equal(failed.result, 'fail');
  assert.deepEqual(
    failed.tests.map(t => [t.name, t.outcome]),
    [['runs', 'assertion']],
  );
  const broken = run('hook');
  assert.equal(broken.result, 'unavailable');
  assert.ok(broken.tests.some(t => t.outcome === 'error'));
});
