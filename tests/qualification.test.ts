import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digestOf } from '@opengxp/kit';
import { readBundle, zipEntries } from '@opengxp/ink-format';
import { verifyBundle } from '@opengxp/jig-bundle';
import { verifyQualification, type Report } from '../apps/cli/src/qualification/index.ts';
import { workflowPins } from '../apps/cli/src/qualification/installation.ts';
import { sealQualification } from '../apps/cli/src/qualification/bundle.ts';

// @req JIG-FR-20
test('installation checks require immutable action and reusable workflow references', () => {
  const ref = 'actions/checkout@' + 'a'.repeat(40);
  const valid = 'steps:\n  - uses: ' + ref + ' # v7\n';
  assert.deepEqual(workflowPins('ci.yml', valid).actions, [ref]);
  for (const other of [
    'uses: actions/checkout@main',
    'uses: actions/checkout@v7',
    'uses: org/tools/.github/workflows/test.yml@dev',
    'uses: >\n  actions/checkout@main',
    '- {uses: actions/checkout@main}',
    '"uses": actions/checkout@latest',
    'uses: ' + ref + 'x',
    '"us\\u0065s": actions/checkout@main',
  ])
    assert.throws(() => workflowPins('ci.yml', valid + other));
  assert.throws(() => workflowPins('ci.yml', '# no checks'));
});

function cli(status: number, args: string[], env = process.env) {
  const child = spawnSync(
    process.execPath,
    ['--no-deprecation', '--import', 'tsx', 'apps/cli/src/main.ts', 'qualify', ...args, '--json'],
    { encoding: 'utf8', env },
  );
  assert.equal(child.status, status, child.stderr || child.stdout);
  return JSON.parse(child.stdout || child.stderr);
}

// @req JIG-FR-20
test('installation evidence records local pins and leaves the operational run and hosted controls open', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jig-iq-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const args = ['--iq', '--out', join(dir, 'installation')];
  if (process.env.JIG_OFFLINE_JOB && !existsSync('.github/workflows')) {
    // The restricted image ships no hosted workflow. It cannot issue an installation result.
    assert.match(cli(3, args).message, /workflows/);
    return;
  }
  const evidence = cli(0, args);
  const replay = verifyQualification(evidence.file, evidence.root, evidence.digest);
  assert.equal(replay.iq, 'recorded');
  assert.equal(replay.oq, 'not-run');
  assert(replay.notRun.includes('Hosted branch protection'));
  assert.deepEqual(replay.installation, evidence.installation);
  assert.equal(replay.installation?.inkRevision, readFileSync('deploy/ink-revision', 'utf8').trim());
  assert(replay.installation?.workflows.length);
  cli(1, args);
});

// @req JIG-FR-20 JIG-FR-11
test('operational evidence travels in one Ink file and independently replays the expected failures', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'jig-oq-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'output');
  const { file, digest, root } = cli(0, ['--oq', '--out', out]);
  const report: Report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
  assert.deepEqual(
    report.results?.map(row => row.checks),
    ['pass', 'block', 'block', 'block'],
  );
  assert.equal(report.release, 'blocked');
  assert.equal(verifyBundle(file, root).status, 1, 'A qualification cannot substitute for a passing product review');
  const fixed = join(out, 'fixed', 'demo.ink');
  assert.throws(() => verifyQualification(fixed, report.samples![0].root, digestOf(readFileSync(fixed))));
  const moved = join(dir, 'only.ink');
  const bytes = readFileSync(file);
  assert.equal(digestOf(bytes), digest);
  writeFileSync(moved, bytes);
  const contents = new Map(
    report.samples!.map(({ name, bundle }) => [bundle, readFileSync(join(out, name, 'demo.ink'))]),
  );
  rmSync(out, { recursive: true });
  const args = ['--verify', moved, '--trust-root', root, '--expect-digest', digest];
  const repeated = cli(0, args);
  assert.equal(repeated.oq, 'reproduced');
  assert.equal(repeated.iq, 'not-run');
  assert.equal(repeated.release, 'blocked');
  cli(2, args.slice(0, -2));
  cli(2, [...args, '--iq']);
  cli(3, args, { ...process.env, GXP_INK_BIN: join(dir, 'absent') });
  assert.throws(() => verifyQualification(moved, root, report.verifierDigest), /digest differs/);
  assert.throws(() => verifyQualification(moved, report.samples![0].root, digest), /Ink refused/);
  const altered = readBundle(bytes);
  const embedded = altered.get('content/' + report.samples![0].bundle.replace(':', '-'))!;
  embedded[0] ^= 1;
  const changed = zipEntries(altered);
  writeFileSync(moved, changed);
  assert.throws(() => verifyQualification(moved, root, digestOf(changed)), /Ink refused/);
  // Even a new synthetic seal cannot explain a claimed result that disagrees with the enclosed trials.
  report.results![1].checks = 'pass';
  const inconsistent = await sealQualification(dir, report, contents);
  assert.throws(
    () => verifyQualification(inconsistent.file, inconsistent.root, inconsistent.digest),
    /observations do not match/,
  );
});
