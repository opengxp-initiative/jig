import assert from 'node:assert/strict';
import { createPublicKey } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { canonicalDigest, digestOf } from '@opengxp/kit';
import { fingerprintOf, payloadOf, predicateType, readBundle, zipEntries } from '@opengxp/ink-format';
import { matchEvidence, type Review, verifyBundle } from '@opengxp/jig-bundle';
import { trailOf } from '@opengxp/jig-trail';
import { evaluate } from '@opengxp/jig-policy';
import { render } from '@opengxp/jig-render';
import { digest } from '@opengxp/jig-schema';
import { demo } from '../demo.ts';
import { assertChangedReview, assertInkOutcome } from '../ink-outcome.ts';

const trials = [
  ['fixed', null, 'pass'],
  ['broken', 'REQUIRED_CHECK_FAILED', 'failedTests'],
  ['green-base', 'RED_RUN_PASSED', 'failedTests'],
  ['tampered', 'ACCEPTANCE_MODIFIED', 'missingReceipts'],
] as const;
export const samplesSchema = z
  .array(z.strictObject({ name: z.string(), root: digest, bundle: digest }))
  .length(trials.length);
type Samples = z.infer<typeof samplesSchema>;

export async function collectSamples(out: string, contents: Map<string, Uint8Array>) {
  const samples: Samples = [];
  for (const [name, , expected] of trials) {
    const dir = join(out, name);
    const { review, verification, bundleDigest } = await demo(dir, name);
    assertInkOutcome(verification, expected);
    if (process.env.JIG_OFFLINE_JOB)
      assert.equal(review.assessment.run.subject.environment.tools.profile, 'restricted-fixture-v1');
    render(dir, review, verification.status === 0, bundleDigest);
    const bytes = readFileSync(join(dir, 'demo.ink'));
    const root = fingerprintOf(createPublicKey(readFileSync(join(dir, 'demo-root.pem'))));
    const bundle = digestOf(bytes);
    contents.set(bundle, bytes);
    samples.push({ name, root, bundle });
  }
  return samples;
}

// For the three expected refusals, inspect the signed review only after Ink has
// checked everything except the specific failed completeness rules.
function signedReview(bytes: Uint8Array): Review {
  const files = readBundle(bytes);
  const records = [...files]
    .filter(([path]) => path.startsWith('records/'))
    .map(([, value]) => JSON.parse(Buffer.from(payloadOf(JSON.parse(Buffer.from(value).toString()))).toString()));
  const changes = records.filter(r => r.predicateType === predicateType('change-record'));
  assert.equal(changes.length, 1);
  const id = digest.parse(changes[0].predicate.impactAssessment.text);
  const data = files.get('content/' + id.replace(':', '-'));
  assert(data);
  const review: Review = JSON.parse(Buffer.from(data).toString());
  assert.equal(canonicalDigest(review), id);
  assert.equal(review.schema, 'jig.review/v1');
  assert.equal(review.nonBindingPilot, true);
  assert.deepEqual(evaluate(review.assessment), review.gate);
  const { run } = review.assessment;
  const trail = trailOf([run.subject, ...run.receipts, review.gate]);
  assert.equal(trail.head, review.checkpoint);
  const stored = files.get('content/' + digestOf(trail.jsonl).replace(':', '-'));
  assert(stored && Buffer.from(stored).toString() === trail.jsonl);
  matchEvidence(files, review, trail.jsonl);
  return review;
}

function checkObservations(name: string, review: Review) {
  const { run } = review.assessment;
  assert.equal(review.gate.release, 'blocked');
  if (name === 'tampered') {
    assert.deepEqual(run.protectedChanges, ['acceptance/reason.test.ts']);
    assert.equal(run.receipts.length, 0);
    return;
  }
  assert.deepEqual(
    run.receipts.slice(0, 2).map(r => r.result),
    ['pass', 'pass'],
  );
  assert.equal(run.pairs.length, 1);
  const [{ red, green }] = run.pairs;
  assert.equal(red.result, name === 'green-base' ? 'pass' : 'fail');
  assert.equal(green.result, name === 'broken' ? 'fail' : 'pass');
  if (name === 'fixed') assert.equal(run.mutationScore, 1);
}

export function operational(samples: Samples, contents: Map<string, Uint8Array>, asOf: string, out?: string) {
  const work = mkdtempSync(join(tmpdir(), 'jig-oq-'));
  try {
    assert.deepEqual(
      samples.map(s => s.name),
      trials.map(([name]) => name),
    );
    const results = trials.map(([name, blocker, expected], i) => {
      const { bundle, root } = samples[i];
      const bytes = contents.get(bundle);
      assert(bytes && digestOf(bytes) === bundle);
      const path = join(work, name + '.ink');
      writeFileSync(path, bytes, { flag: 'wx' });
      const outcome = verifyBundle(path, root, undefined, { asOf, bundle });
      assertInkOutcome(outcome, expected);
      const review = outcome.review ?? signedReview(bytes);
      const { gate } = review;
      checkObservations(name, review);
      if (blocker) assert(gate.blockers.includes(blocker), name + ' ' + gate.blockers.join(', '));
      assert.equal(gate.checks, blocker ? 'block' : 'pass');
      return {
        name,
        blocker,
        checks: gate.checks,
        release: gate.release,
        environment: review.assessment.run.subject.environment,
        bundle,
        reviewDigest: canonicalDigest(review),
        verification: outcome.report,
      };
    });
    const path = join(work, 'fixed.ink'),
      root = samples[0].root;
    const wrongRoot = verifyBundle(path, samples[1].root, undefined, { asOf });
    const wrongCommit = verifyBundle(path, root, undefined, { asOf, commit: '0'.repeat(40) });
    assertInkOutcome(wrongRoot, 'wrongRoot');
    assertInkOutcome(wrongCommit, 'wrongCommit');
    const files = readBundle(readFileSync(path));
    const id = results[0].reviewDigest;
    const reviewBytes = files.get('content/' + id.replace(':', '-'));
    assert(reviewBytes?.length);
    reviewBytes[0] ^= 1;
    const altered = join(out ?? work, 'altered.ink');
    writeFileSync(altered, zipEntries(files), { flag: 'wx', mode: 0o600 });
    const outcome = verifyBundle(altered, root, undefined, { asOf });
    assertChangedReview(outcome, id);
    return { results, wrongRoot: wrongRoot.report, wrongCommit: wrongCommit.report, altered: outcome.report };
  } finally {
    rmSync(work, { force: true, recursive: true });
  }
}
