import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, renameSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { challenge, challengeDigest, type Observations } from '../apps/cli/src/challenge/index.ts';
import { recordExercise } from '../apps/cli/src/challenge/records.ts';
import { assertChangedReview, assertInkOutcome } from '../apps/cli/src/ink-outcome.ts';

// @req JIG-FR-11 JIG-FR-17
test('a failed qualification check must report exactly the expected refusal', () => {
  const checks = ['bundle', 'trust', 'integrity', 'time', 'authority', 'chains', 'signers', 'complete'].map(id => ({
    id,
    result: id === 'complete' ? 'fail' : 'pass',
    findings: id === 'complete' ? [{ code: 'C-RESULT', message: 'rule "tests" ("require") failed' }] : [],
  }));
  const refusal = { status: 1, report: { result: 'FAIL', checks } };
  assertInkOutcome(refusal, 'failedTests');
  const digest = 'sha256:' + 'a'.repeat(64);
  const findings = [
    { code: 'I-DIGEST', path: 'content/' + digest.replace(':', '-'), message: 'digest mismatch' },
    { code: 'I-DANGLING', message: 'impactAssessment.text names ' + digest + ', which is not in the bundle' },
  ];
  const altered = {
    status: 1,
    report: {
      result: 'FAIL',
      checks: checks.map(({ id }) =>
        id === 'integrity' ? { id, result: 'fail', findings } : { id, result: 'pass', findings: [] },
      ),
    },
  };
  assertChangedReview(altered, digest);
  findings[1].message = 'another object is missing';
  assert.throws(() => assertChangedReview(altered, digest));
  for (const other of ['wrongRoot', 'wrongCommit', 'changedBytes', 'missingReceipts'] as const)
    assert.throws(() => assertInkOutcome(refusal, other), /Unexpected Ink findings/);
  assert.throws(() => assertInkOutcome({ status: 3, reason: 'unavailable' }, 'failedTests'), /did not complete/);
  const last = checks.at(-1)!;
  last.findings[0].message = 'rule "another" ("require") failed';
  assert.throws(() => assertInkOutcome(refusal, 'failedTests'), /Unexpected Ink findings/);
  last.findings[0].message = 'rule "tests" ("require") failed';
  checks[1].result = 'fail';
  checks[1].findings.push({ code: 'T-UNVOUCHED', message: 'Unexpected root' });
  assert.throws(() => assertInkOutcome(refusal, 'failedTests'), /Unexpected Ink findings/);
  checks.splice(1, 1);
  assert.throws(() => assertInkOutcome(refusal, 'failedTests'));
});

// @req JIG-FR-16
test('a fresh connection distinguishes a false success from a lost reply and a repeated correction', () => {
  const {
    before,
    attempts: [rollback, lost, retry],
  } = recordExercise();
  assert.equal(rollback.client, 'Saved');
  assert.deepEqual(rollback.observed, before);
  assert.equal(lost.client, 'Unknown');
  assert.equal(lost.observed.revision, 2);
  assert.equal(lost.observed.value, 'Lot 71');
  assert.equal(lost.observed.history.length, 1);
  assert.equal(lost.observed.history[0].operation, lost.operation);
  assert.equal(retry.client, 'Already applied');
  assert.deepEqual(retry.observed, lost.observed);
});

// @req JIG-FR-15 JIG-FR-16 JIG-FR-17
test('a synthetic challenge retains both outcomes, refuses unrelated failures and replays offline', async t => {
  const work = mkdtempSync(join(tmpdir(), 'jig-challenge-test-'));
  t.after(() => rmSync(work, { force: true, recursive: true }));
  const out = join(work, 'review');
  const result = await challenge(out);
  const json = join(out, 'observations.json');
  const bytes = readFileSync(json);
  const { rows, records }: Observations = JSON.parse(bytes.toString());
  assert.equal(rows.length, 6);
  assert(rows.every(r => r.release === 'blocked'));
  assert.deepEqual(
    rows.slice(0, 2).map(r => [r.checks, r.allowsTab]),
    [
      ['pass', false],
      ['pass', true],
    ],
  );
  assert.deepEqual(
    rows.slice(2).map(r => [r.cases[1].candidate, r.mutation, r.ink]),
    [
      ['pass', '1 of 1 killed', 'PASS'],
      ['fail', 'Not run', 'FAIL'],
      ['pass', '1 of 1 killed', 'PASS'],
      ['pass', 'No target', 'FAIL'],
    ],
  );
  assert.equal(new Set(rows.map(r => r.cases[0].digest)).size, 1);
  assert.deepEqual(records, recordExercise());
  assert.deepEqual(await challenge(out, result.digest), { ...result, replay: true });
  await assert.rejects(challenge(out), /EEXIST/);
  const verify = (args: string[], env = process.env) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', 'apps/cli/src/main.ts', 'challenge', 'verify', out, '--json', ...args],
      { env, encoding: 'utf8' },
    );
  assert.equal(verify([]).status, 2);
  const pin = ['--expect-digest', result.digest];
  assert.equal(verify(pin, { ...process.env, GXP_INK_BIN: join(work, 'absent') }).status, 3);
  assert.equal(verify(['--expect-digest', 'sha256:' + '0'.repeat(64)]).status, 1);
  writeFileSync(json, '{}');
  await assert.rejects(challenge(out, result.digest), /digest mismatch/);
  writeFileSync(json, bytes);
  const root = join(out, 'clarified-spaces', 'assessment-root.pem');
  const original = readFileSync(root);
  writeFileSync(root, readFileSync(join(out, 'original-trim', 'assessment-root.pem')));
  await assert.rejects(challenge(out, result.digest), /digest mismatch/);
  // Even a new inventory cannot turn a foreign trust failure into the expected tests refusal.
  const handoff = join(out, 'clarified-spaces', 'handoff.json');
  const wrongRoot = JSON.parse(readFileSync(join(out, 'original-trim', 'handoff.json'), 'utf8')).root;
  const receipt = readFileSync(handoff, 'utf8');
  writeFileSync(handoff, JSON.stringify({ ...JSON.parse(receipt), root: wrongRoot }));
  await assert.rejects(challenge(out, challengeDigest(out)));
  writeFileSync(root, original);
  writeFileSync(handoff, JSON.stringify({ ...JSON.parse(receipt), bundle: 'sha256:' + '1'.repeat(64) }));
  await assert.rejects(challenge(out, challengeDigest(out)), /Ink verification did not complete/);
  const originalPins = JSON.parse(receipt);
  writeFileSync(handoff, JSON.stringify({ ...originalPins, timestampTrust: 'sha256:' + '0'.repeat(64) }));
  await assert.rejects(challenge(out, challengeDigest(out)), /timestamp trust/);
  writeFileSync(handoff, JSON.stringify({ ...originalPins, policy: undefined }));
  await assert.rejects(challenge(out, challengeDigest(out)), /policy/);
  writeFileSync(handoff, receipt);
  const refused = join(out, 'clarified-spaces', 'assessment.json');
  const sealed = readFileSync(refused, 'utf8');
  const altered = JSON.parse(sealed);
  delete altered.assessment.processSeal;
  writeFileSync(refused, JSON.stringify(altered));
  await assert.rejects(challenge(out, challengeDigest(out)), /Review differs/);
  writeFileSync(refused, sealed);
  renameSync(json, join(work, 'removed'));
  await assert.rejects(challenge(out, result.digest), /inventory/);
  symlinkSync(join(work, 'removed'), json);
  await assert.rejects(challenge(out, result.digest), /regular file/);
});
