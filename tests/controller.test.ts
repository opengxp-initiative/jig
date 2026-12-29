import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson, canonicalDigest } from '@opengxp/kit';
import { signEnvelope, signerFromSeed, zipEntries, readBundle } from '@opengxp/ink-format';
import { verifyProcess, processType, defaultProcess } from '@opengxp/jig-process';
import { evaluate, decisionType, revision, type Assessment } from '@opengxp/jig-policy';
import { checkTrail, trailOf } from '@opengxp/jig-trail';
import { verifyBundle, defaultVerifier } from '@opengxp/jig-bundle';
import { html } from '@opengxp/jig-render';
import { readiness } from '@opengxp/jig-readiness';
import { runTest, assess } from '@opengxp/jig-harness';
import { collect, demo, sampleRepository } from '../apps/cli/src/demo.ts';

function work(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'jig-qualification-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
const qa = signerFromSeed(new Uint8Array(32).fill(22));
const sign = (v: unknown, type = processType) => signEnvelope(Buffer.from(canonicalJson(v)), [qa], type);

// @req JIG-FR-04 JIG-INV-11 JIG-INV-14
test('a valid QA seal cannot weaken stage order, mutation, review, retry or omission floors', () => {
  const p = defaultProcess(),
    pin = canonicalDigest(p);
  assert.deepEqual(verifyProcess(p, sign(p), qa.publicKey, pin), p);
  assert.throws(() => verifyProcess(p, sign(p), qa.publicKey, canonicalDigest('wrong')));
  assert.throws(() => verifyProcess(p, sign(p), signerFromSeed(new Uint8Array(32)).publicKey, pin));
  for (const weaken of [
    (x: typeof p) => x.stages.reverse(),
    (x: typeof p) => x.invariants.fill('fail-closed'),
    (x: typeof p) => (x.tiers['2'].mutationFloor = 0),
    (x: typeof p) => (x.tiers['3'].securityReview = false),
    (x: typeof p) => (x.tiers['3'].passAfterRetry = 'allow'),
    (x: typeof p) => (x.tiers['2'].signatures = 1),
    (x: typeof p) =>
      x.preApprovedNotApplicable.push({ check: 'acceptance', tiers: [1], when: 'always', rationale: 'test' }),
  ]) {
    const copy = structuredClone(p);
    weaken(copy);
    assert.throws(() => verifyProcess(copy, sign(copy), qa.publicKey, canonicalDigest(copy)), /PROCESS_INVARIANT/);
  }
  p.extraSteps.push({ id: 'legal', after: 'S6', role: 'reviewer', tiers: [3], signers: 1 });
  assert.throws(() => verifyProcess(p, sign(p), qa.publicKey, canonicalDigest(p)));
  assert.deepEqual(verifyProcess(p, sign(p), qa.publicKey, canonicalDigest(p), new Set(['legal'])), p);
});

// @req JIG-FR-10 JIG-FR-06 JIG-FR-08 JIG-INV-01 JIG-INV-03 JIG-INV-04 JIG-INV-05 JIG-INV-06 JIG-INV-12 JIG-INV-15 JIG-INV-16
test('the local gate replays observed evidence and refuses defective and stale decisions', t => {
  const fixture = sampleRepository(work(t)),
    a = collect(fixture);
  const good = evaluate(a);
  assert.equal(good.checks, 'pass', canonicalJson(good));
  assert.equal(good.release, 'blocked');
  assert.ok(good.releaseReasons.includes('LOCAL_RUNNER'));
  assert.equal(a.run.mutationScore, 1);
  assert.deepEqual(
    a.run.receipts.map(r => r.result),
    ['pass', 'pass', 'fail', 'pass', 'fail'],
  );
  const blocks = (code: string, edit: (x: Assessment) => void) => {
    const changed: Assessment = structuredClone(a);
    edit(changed);
    const gate = evaluate(changed);
    assert.ok(
      gate.blockers.some(c => c === code),
      code + ' ' + gate.blockers.join(' '),
    );
  };
  blocks('REQUIRED_CHECK_FAILED', x => x.run.receipts.splice(2, 1));
  blocks('REQUIRED_CHECK_FAILED', x => (x.run.receipts[1].exitCode = 1));
  blocks('REQUIRED_CHECK_FAILED', x => (x.run.receipts[0].stdout = '[]'));
  blocks('REQUIRED_CHECK_FAILED', x => (x.run.mutationRuns = []));
  blocks('REQUIRED_CHECK_FAILED', x => (x.run.mutationPlan = []));
  blocks('REQUIRED_CHECK_FAILED', x => x.run.changed.push('.github/workflows/test.yml'));
  blocks('REQUIRED_CHECK_FAILED', x => (x.run.pairs[0].green.tests[0].skipped = true));
  blocks('REQUIRED_CHECK_FAILED', x => (x.registry.cases![0].approved = false));
  blocks('REQUIRED_CHECK_FAILED', x => (x.run.receipts[1].result = 'fail'));
  blocks('CHECK_UNAVAILABLE', x => (x.run.receipts[0].result = 'unavailable'));
  blocks('CHECK_UNAVAILABLE', x => (x.run.mutationScore = null));
  blocks('MUTATION_BELOW_FLOOR', x => (x.run.mutationScore = 0.69));
  blocks('ACCEPTANCE_MODIFIED', x => (x.run.pairs[0].green.testDigest = 'sha256:wrong'));
  blocks('RED_RUN_PASSED', x => (x.run.pairs[0].red.result = 'pass'));
  blocks('DELIVERED_STATE_MISMATCH', x => (x.delivered.tree = '0'.repeat(40)));
  blocks('UNTRACED_TEST', x => (x.trace.tests = []));
  blocks('TIER_BELOW_REQUIREMENT', x => (x.tier = 1));
  blocks('UNAPPROVED_REQUIREMENT', x => (x.trace.requirements[0].approved = false));
  const body = { kind: 'review' as const, subject: revision(a), meaning: 'Reviewed' };
  const decision = { body, envelope: sign(body, decisionType) };
  blocks('SIGNATURE_SUBJECT_MISMATCH', x => {
    x.decisions = [decision];
    x.run.subject.head = x.run.subject.base;
  });
  blocks('SIGNER_NOT_HUMAN', x => (x.decisions = [decision]));
  blocks('UNSIGNED_OMISSION', x => (x.decisions = [{ ...decision, body: { ...body, kind: 'omission' } }]));
  const { repo, base } = fixture;
  writeFileSync(join(repo.root, 'acceptance/reason.test.ts'), "throw Error('not an assertion');");
  repo.git('commit', '-am', 'Break collection');
  assert.equal(runTest(repo, repo.resolve('HEAD'), 'acceptance/reason.test.ts', 'broken').result, 'unavailable');
  const tampered = assess(repo, base, 'HEAD', 'unit.test.ts');
  assert.equal(tampered.receipts.length, 0);
  assert.ok(evaluate({ ...a, run: tampered }).blockers.includes('ACCEPTANCE_MODIFIED'));
});

// @req JIG-FR-07 JIG-INV-10
test('rewriting, truncating or reordering the local trail invalidates the signed checkpoint', () => {
  const events = [{ kind: 'draft' }, { kind: 'check' }];
  const { head, jsonl } = trailOf(events);
  assert.deepEqual(checkTrail(jsonl, head), events);
  for (const altered of [
    jsonl.replace('draft', 'other'),
    jsonl.slice(0, -1),
    trailOf(events.slice(0, 1)).jsonl,
    trailOf(events.reverse()).jsonl,
  ])
    assert.throws(() => checkTrail(altered, head));
});

// @req JIG-FR-09 JIG-INV-02
test('readiness distinguishes a missing artifact from an unchecked host rule', t => {
  const { repo } = sampleRepository(work(t));
  const report = readiness(repo.root, true);
  assert.equal(report.checks.length, 14);
  assert.equal(report.checks.find(c => c.id === 'R-03')?.status, 'pass');
  assert.equal(report.checks.find(c => c.id === 'R-05')?.status, 'not-run');
  assert.equal(report.checks.find(c => c.id === 'R-01')?.status, 'fail');
});

const available = existsSync(process.env.GXP_INK_BIN ?? defaultVerifier);

// @req JIG-FR-11 JIG-FR-17
test('a verifier exit code that contradicts its report cannot establish an expected refusal', t => {
  const dir = work(t);
  const bundle = join(dir, 'synthetic.ink');
  writeFileSync(bundle, 'synthetic bytes');
  const verifier = join(process.cwd(), 'tests/fixtures/ink-status.sh');
  for (const status of [0, 1]) {
    const outcome = verifyBundle(bundle, join(dir, 'status-' + status + '.pem'), verifier);
    assert.equal(outcome.status, 1);
    assert.match(outcome.reason ?? '', /exit status/);
    assert.equal(outcome.report, undefined);
  }
});

// @req JIG-FR-11 JIG-INV-04
test('the CLI rejects ambiguous bundle selection and unused verification pins', () => {
  for (const [command, ...args] of [
    ['verify', 'first.ink', '--bundle', 'second.ink', '--trust-root', 'root.pem'],
    ['verify', 'first.ink', 'second.ink', '--trust-root', 'root.pem'],
    ['verify', '--bundle', 'first.ink', '--bundle=second.ink', '--trust-root', 'root.pem'],
    ['verify', 'example.ink', '--trust-root', 'root.pem', '--expect-policy=a', '--expect-policy', 'b'],
    ['init', '--expect-process', canonicalDigest('process')],
    ['init', '--expect-policy', canonicalDigest('policy')],
    ['init', '--expect-commit', '0'.repeat(40)],
  ]) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'apps/cli/src/main.ts', command, ...args, '--json'],
      {
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, 2, result.stderr);
    assert.match(JSON.parse(result.stderr).message, /exactly one bundle|require|Repeated/);
  }
});

// @req JIG-FR-13 JIG-FR-11 JIG-FR-07 JIG-FR-09 JIG-INV-10
test('synthetic Git to Ink verification, tampering and safe review output', async t => {
  const dir = join(work(t), 'demo');
  const { review, verification } = await demo(dir);
  const path = join(dir, 'demo.ink'),
    root = join(dir, 'demo-root.pem');
  assert.equal(review.gate.checks, 'pass');
  assert.equal(verifyBundle(path, root, join(dir, 'missing')).status, 3);
  assert.deepEqual(checkTrail(readFileSync(join(dir, 'events.jsonl'), 'utf8'), review.checkpoint).at(-1), review.gate);
  const { compareItem } = await import('../apps/cli/src/recheck.ts');
  const repeat = structuredClone(review.assessment);
  assert.equal(compareItem(review, repeat, 'REQ-0001.1').reproduced, true);
  assert.throws(() => compareItem(review, repeat, 'MISSING'));
  repeat.run.subject.environment.tools.node = 'unreviewed';
  assert.equal(compareItem(review, repeat, 'REQ-0001.1').reproduced, false);
  assert.match(html(review, true), /Reject blank input and accept a reason/);
  review.assessment.requirements[0].title = '<script>unsafe()</script>';
  const rendered = html(review, false);
  assert.ok(rendered.includes('&lt;script&gt;') && !rendered.includes('<script>'));
  assert.ok(rendered.includes('Release blocked') && rendered.includes('Local assessment only'));
  if (!available) {
    assert.equal(verification.status, 3);
    assert.ok(!process.env.GXP_INK_BIN, 'Explicitly configured verifier missing');
    t.diagnostic('gxp-ink absent. Only the unavailable path ran. Use npm run qualify for interoperability.');
    return;
  }
  assert.equal(verification.status, 0, JSON.stringify(verification.report));
  assert.equal(verification.report.result, 'PASS');
  for (const field of ['commit', 'policy', 'process', 'bundle', 'timestampTrust', 'asOf']) {
    const empty = verifyBundle(path, root, undefined, { [field]: '' });
    assert.equal(empty.status, 2, field);
    assert.ok(!empty.review);
  }
  assert.equal(verifyBundle(path, root, undefined, { commit: review.assessment.run.subject.head }).status, 0);
  assert.equal(verifyBundle(path, root, undefined, { commit: review.assessment.run.subject.base }).status, 1);
  assert.equal(verifyBundle(path, root, undefined, { process: canonicalDigest('wrong process') }).status, 1);
  const entries = readBundle(readFileSync(path));
  const content = [...entries.keys()].find(p => p.startsWith('content/') && entries.get(p)!.length > 0)!;
  entries.get(content)![0] ^= 1;
  writeFileSync(path, zipEntries(entries));
  const changed = verifyBundle(path, root);
  assert.equal(changed.status, 1);
  assert.ok(!changed.review);
});

// @req JIG-FR-12
test('container command pins the runner, restricts resources and only mounts read-only inputs', async () => {
  const { image, containerArgs, runtime } = await import('../packages/harness/src/runner.ts');
  const args = containerArgs('synthetic', '/tmp/source', 'unit.test.ts');
  for (const required of [
    '--pull=never',
    '--read-only',
    '--network=none',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges=true',
    '--pids-limit=96',
    '--memory=384m',
    '--cpus=1',
    image,
  ])
    assert.ok(args.includes(required));
  assert.match(args[args.indexOf('--user') + 1], /^[1-9]\d*:/);
  const mounts = args.filter(p => p.startsWith('type=bind'));
  assert.equal(mounts.length, 2);
  assert.ok(mounts.every(p => p.endsWith(',readonly') && !p.includes('docker.sock')));
  assert.throws(() => containerArgs('synthetic', '/tmp/a,b', 'unit.test.ts'), /mount/);
  assert.equal('node@' + runtime(true).image, image);
});
