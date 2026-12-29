import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPublicKey } from 'node:crypto';
import { fingerprintOf, readBundle } from '@opengxp/ink-format';
import { canonicalJson, canonicalDigest, digestOf } from '@opengxp/kit';
import { matchEvidence, verifyBundle, type Review } from '@opengxp/jig-bundle';
import { evaluate } from '@opengxp/jig-policy';
import { checkTrail } from '@opengxp/jig-trail';
import { trials, runTrials } from './trials.ts';
import { recordExercise } from './records.ts';
import { renderChallenge } from './render.ts';
import { handoff as handoffSchema } from '../handoff.ts';
import { assertInkOutcome } from '../ink-outcome.ts';

const sidecars = ['assessment.ink', 'assessment-root.pem', 'assessment.json', 'events.jsonl', 'handoff.json'];
export function challengeDigest(dir: string) {
  const files: Record<string, string> = {};
  function inspect(folder: string, names: string[]) {
    const path = join(dir, folder);
    assert(lstatSync(path).isDirectory(), 'Expected a regular directory');
    assert.deepEqual(readdirSync(path).sort(), [...names].sort(), 'Unexpected challenge inventory');
    for (const name of names) {
      if (!folder && trials.some(t => t.id === name)) continue;
      const file = join(path, name);
      const stat = lstatSync(file);
      assert(stat.isFile() && stat.size <= 4 * 1024 * 1024, 'Expected a small regular file');
      files[join(folder, name)] = digestOf(readFileSync(file));
    }
  }
  inspect('', ['index.html', 'observations.json', ...trials.map(t => t.id)]);
  for (const t of trials) inspect(t.id, sidecars);
  return canonicalDigest({ schema: 'jig.challenge/v1', files });
}

// A refused check is useful only if the independent verifier reports this exact failure.
function confirmInk(path: string, review: Review) {
  const handoff = handoffSchema.parse(JSON.parse(readFileSync(join(path, 'handoff.json'), 'utf8')));
  const { assessment, gate } = review;
  const { head, tree, base } = assessment.run.subject;
  assert.equal(handoff.timestampSource, 'synthetic');
  assert.equal(
    handoff.root,
    fingerprintOf(createPublicKey(readFileSync(join(path, 'assessment-root.pem')))),
    'Unexpected challenge root',
  );
  assert.equal(handoff.commit, head);
  assert.equal(handoff.base, base);
  assert.equal(handoff.checkpoint, review.checkpoint);
  assert.equal(handoff.registry, canonicalDigest(assessment.registry));
  assert.equal(handoff.process, canonicalDigest(assessment.process));
  const trail = readFileSync(join(path, 'events.jsonl'), 'utf8');
  checkTrail(trail, review.checkpoint);
  const bundle = join(path, 'assessment.ink');
  const result = verifyBundle(bundle, join(path, 'assessment-root.pem'), undefined, {
    bundle: handoff.bundle,
    commit: head,
    policy: handoff.policy,
    process: handoff.process,
    timestampTrust: handoff.timestampTrust,
  });
  if (result.status === 3) throw Object.assign(Error(result.reason), { code: 'ENOENT' });
  assertInkOutcome(result, gate.checks === 'pass' ? 'pass' : 'failedTests');
  for (const subject of ['gitCommit ' + head, 'gitTree ' + tree, 'sha256 ' + gate.subject.slice(7)])
    assert(result.report.summary.subjects.includes(subject), 'Unexpected Ink subject');
  if (gate.checks === 'pass') {
    assert.deepEqual(result.review, review);
    return 'PASS';
  }
  // Only this policy refusal permits inspection. Recheck the exact bytes that passed Ink's other checks.
  const bytes = readFileSync(bundle);
  assert.equal(digestOf(bytes), handoff.bundle);
  matchEvidence(readBundle(bytes), review, trail, handoff.timestampTrust);
  return 'FAIL';
}

function observations(dir: string, probes: boolean[]) {
  assert.deepEqual(probes, [false, true, false, true, false, false], 'Unexpected tab observations');
  const bases = new Map<boolean, string>();
  const rows = trials.map((trial, i) => {
    const path = join(dir, trial.id);
    const review: Review = JSON.parse(readFileSync(join(path, 'assessment.json'), 'utf8'));
    const { assessment, gate } = review;
    const { run } = assessment;
    assert(review.nonBindingPilot && review.timestampSource === 'synthetic');
    assert.deepEqual(gate, evaluate(assessment));
    assert.equal(gate.release, 'blocked');
    assert.deepEqual(run.changed, ['record.ts']);
    if (!bases.has(trial.clarified)) bases.set(trial.clarified, run.subject.base);
    assert.equal(run.subject.base, bases.get(trial.clarified));
    const failed = trial.id === 'clarified-spaces';
    const empty = trial.id === 'clarified-pattern';
    const cases = trial.clarified
      ? ['acceptance/reason.test.ts', 'acceptance/tab.test.ts']
      : ['acceptance/reason.test.ts'];
    assert.deepEqual(
      run.pairs.map(p => p.path),
      cases,
    );
    for (const [j, pair] of run.pairs.entries()) {
      assert.equal(pair.red.result, 'fail');
      assert.equal(pair.green.result, failed && j === 1 ? 'fail' : 'pass');
      if (pair.green.result === 'fail') assert.equal(pair.green.tests[0].outcome, 'assertion');
    }
    assert.deepEqual(
      run.receipts.slice(0, 2).map(r => r.result),
      ['pass', 'pass'],
    );
    assert.equal(run.mutationPlan.length, failed || empty ? 0 : 1);
    assert.equal(run.mutationScore, failed || empty ? null : 1);
    assert.equal(gate.checks, failed || empty ? 'block' : 'pass');
    const expected = ['SIGNER_NOT_HUMAN'];
    if (failed || empty) expected.push('CHECK_UNAVAILABLE');
    if (failed) expected.push('REQUIRED_CHECK_FAILED', 'UNTRACED_TEST');
    assert.deepEqual([...gate.blockers].sort(), expected.sort());
    const ink = confirmInk(path, review);
    return {
      ...trial,
      allowsTab: probes[i],
      base: run.subject.base,
      head: run.subject.head,
      cases: run.pairs.map(p => ({
        file: p.path,
        digest: p.red.testDigest,
        base: p.red.result,
        candidate: p.green.result,
      })),
      mutation: failed ? 'Not run' : empty ? 'No target' : '1 of 1 killed',
      checks: gate.checks,
      blockers: gate.blockers,
      ink,
      release: gate.release,
    };
  });
  assert.equal(new Set(rows.map(r => r.head)).size, rows.length, 'Repeated candidate');
  assert.notEqual(bases.get(false), bases.get(true));
  for (const index of [0, 1]) assert.equal(new Set(rows.map(r => r.cases[index]?.digest).filter(Boolean)).size, 1);
  return { rows, records: recordExercise() };
}

export type Observations = ReturnType<typeof observations>;

export async function challenge(dir: string, expected?: string) {
  const replay = expected !== undefined;
  if (replay) {
    assert.match(expected, /^sha256:[a-f0-9]{64}$/);
    assert.equal(challengeDigest(dir), expected, 'Challenge digest mismatch');
  } else mkdirSync(dir, { mode: 0o700 });
  const json = join(dir, 'observations.json');
  const probes = replay
    ? (JSON.parse(readFileSync(json, 'utf8')) as Observations).rows.map(r => r.allowsTab)
    : await runTrials(dir);
  const data = observations(dir, probes);
  for (const [file, body] of [
    ['observations.json', canonicalJson(data) + '\n'],
    ['index.html', renderChallenge(data)],
  ]) {
    const path = join(dir, file);
    if (replay) assert.equal(readFileSync(path, 'utf8'), body, 'Inconsistent ' + file);
    else writeFileSync(path, body, { mode: 0o600, flag: 'wx' });
  }
  const digest = challengeDigest(dir);
  if (replay) assert.equal(digest, expected);
  return {
    dir,
    digest,
    replay,
    assessments: data.rows.length,
    refused: data.rows.filter(r => r.ink === 'FAIL').length,
    release: 'blocked',
  };
}
