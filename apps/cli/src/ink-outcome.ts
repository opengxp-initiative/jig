import assert from 'node:assert/strict';
import type { verifyBundle } from '@opengxp/jig-bundle';

type Check = { id: string; result: string; findings: { code: string; message: string; path?: string }[] };

// These are the only exceptions expected from the pinned verifier in the synthetic rehearsals.
const exceptions = {
  pass: [],
  failedTests: [['complete', 'fail', ['C-RESULT', 'rule "tests" ("require") failed']]],
  missingReceipts: [
    [
      'complete',
      'fail',
      ['C-REQ-MISSING', 'rule "tests" ("require") failed'],
      ['C-REQ-MISSING', 'rule "receipts" ("link") failed'],
    ],
  ],
  wrongRoot: [
    ['trust', 'fail', 'T-SELF-ROOTED', 'T-UNVOUCHED'],
    ['time', 'indeterminate', 'TM-CLAIMED'],
  ],
  wrongCommit: [['signers', 'fail', 'S-REVISION']],
  changedBytes: [['integrity', 'fail', 'I-DANGLING', 'I-DIGEST']],
};

export function assertInkOutcome(result: ReturnType<typeof verifyBundle>, expected: keyof typeof exceptions) {
  const { status, report, reason } = result;
  assert(report && !reason, 'Ink verification did not complete');
  assert.equal(status, expected === 'pass' ? 0 : 1);
  assert.equal(report.result, expected === 'pass' ? 'PASS' : 'FAIL');
  const checks: Check[] = report.checks;
  assert.deepEqual(
    checks.map(c => c.id),
    ['bundle', 'trust', 'integrity', 'time', 'authority', 'chains', 'signers', 'complete'],
  );
  const issues = [];
  for (const { id, result, findings } of checks) {
    assert(Array.isArray(findings));
    if (result === 'pass' && !findings.length) continue;
    // A code can apply to many signed objects. For policy failures the specific rules also matter.
    const details =
      id === 'complete' ? findings.map(f => [f.code, f.message]) : [...new Set(findings.map(f => f.code))].sort();
    issues.push([id, result, ...details]);
  }
  assert.deepEqual(issues, exceptions[expected], 'Unexpected Ink findings for ' + expected);
}

export function assertChangedReview(result: ReturnType<typeof verifyBundle>, digest: string) {
  assertInkOutcome(result, 'changedBytes');
  const checks: Check[] = result.report.checks;
  const findings = checks.find(c => c.id === 'integrity')!.findings;
  assert.deepEqual(
    findings.map(f => [f.code, f.code === 'I-DIGEST' ? f.path : f.message]),
    [
      ['I-DIGEST', 'content/' + digest.replace(':', '-')],
      ['I-DANGLING', 'impactAssessment.text names ' + digest + ', which is not in the bundle'],
    ],
  );
}
