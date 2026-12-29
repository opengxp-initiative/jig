import { canonicalDigest, canonicalJson, digestOf } from '@opengxp/kit';
import { verifyEnvelope, keyIdOf, type Envelope } from '@opengxp/ink-format';
import {
  type ProcessDefinition,
  type Requirement,
  type ItemVerdict,
  blockerCode,
  omissionSchema,
} from '@opengxp/jig-schema';
import { enforceFloors } from '@opengxp/jig-process';
import type { TraceInput, TraceMatrix } from '@opengxp/jig-trace';
import type { Run } from '@opengxp/jig-harness';
import type { KeyObject } from 'node:crypto';

import { reconcile } from './replay.ts';
type Blocker = ReturnType<typeof blockerCode.parse>;
export const limits = [
  'Use trusted TypeScript fixtures only. The operator controls the runner and its signing keys.',
  'A red assertion and a passing test do not establish intended use, coverage of other paths or clinical suitability.',
  'Mutation covers changed comparison and boolean operators only. No runtime or deployment identity was checked.',
  'Registry signatures bind bytes. Human identity and fresh authentication are outside this local assessment.',
];
export const decisionType = 'application/vnd.opengxp.jig.decision+json';
export type Decision = {
  envelope: Envelope;
  body: { kind: 'review' | 'omission'; subject: string; meaning: string; omission?: unknown };
};
export type Assessment = {
  registry: Pick<TraceInput, 'requirements' | 'cases'>;
  run: Run;
  process: ProcessDefinition;
  processSeal?: Envelope;
  trace: TraceMatrix;
  requirements: Requirement[];
  tier: 1 | 2 | 3;
  delivered: { head: string; tree: string };
  decisions?: Decision[];
  reviewers?: ReadonlyMap<string, KeyObject>;
};
export function revision(input: Assessment) {
  return canonicalDigest({
    ...input.run.subject,
    policy: canonicalDigest(input.process),
    tier: input.tier,
    registry: canonicalDigest(input.registry),
    scope: canonicalDigest(input.run.changed),
    mutationPlan: canonicalDigest(input.run.mutationPlan),
    requirements: canonicalDigest(input.requirements),
    receipts: canonicalDigest(input.run.receipts),
    trace: canonicalDigest(input.trace),
  });
}

export function evaluate(input: Assessment) {
  const { run, process, trace, delivered, tier, requirements } = input;
  const blockers = new Set<Blocker>();
  try {
    enforceFloors(process);
  } catch {
    blockers.add('PROCESS_INVARIANT_VIOLATION');
  }
  const subject = revision(input);
  if (!reconcile(input)) blockers.add('REQUIRED_CHECK_FAILED');
  if (delivered.head !== run.subject.head || delivered.tree !== run.subject.tree)
    blockers.add('DELIVERED_STATE_MISMATCH');
  if (run.protectedChanges.length) blockers.add('ACCEPTANCE_MODIFIED');
  if (
    !requirements.length ||
    requirements.some(r => !trace.requirements.some(t => t.id === r.id && t.version === r.version && t.approved))
  )
    blockers.add('UNAPPROVED_REQUIREMENT');
  if (requirements.some(r => r.tier > tier)) blockers.add('TIER_BELOW_REQUIREMENT');
  if (trace.result !== 'pass' || !trace.tests.length) blockers.add('UNTRACED_TEST');
  if (!run.pairs.length || run.pairs.length !== run.sources.length) blockers.add('CHECK_UNAVAILABLE');
  for (const id of ['baseline', 'unit']) {
    const receipt = run.receipts.find(r => r.id === id);
    if (!receipt || receipt.result === 'unavailable' || receipt.result === 'not-run') blockers.add('CHECK_UNAVAILABLE');
    else if (receipt.result !== 'pass') blockers.add('REQUIRED_CHECK_FAILED');
  }
  for (const pair of run.pairs) {
    const { path, red, green } = pair;
    const expected = trace.tests
      .filter(t => t.path === path)
      .map(t => t.name)
      .sort();
    const source = run.sources.find(s => s.path === path);
    if (!source || red.testDigest !== digestOf(source.source) || green.testDigest !== red.testDigest)
      blockers.add('ACCEPTANCE_MODIFIED');
    if (red.commit !== run.subject.base || green.commit !== run.subject.head || green.tree !== run.subject.tree)
      blockers.add('DELIVERED_STATE_MISMATCH');
    if (
      !expected.length ||
      [red, green].some(r => canonicalJson(r.tests.map(t => t.name).sort()) !== canonicalJson(expected))
    )
      blockers.add('UNTRACED_TEST');
    if (red.result === 'pass' || red.tests.some(t => t.outcome === 'pass')) blockers.add('RED_RUN_PASSED');
    if (red.result !== 'fail' || !red.tests.every(t => t.outcome === 'assertion'))
      blockers.add('REQUIRED_CHECK_FAILED');
    if (green.result !== 'pass') blockers.add('REQUIRED_CHECK_FAILED');
  }
  if (run.receipts.some(r => r.result === 'unavailable' || r.result === 'not-run')) blockers.add('CHECK_UNAVAILABLE');
  const rule = process.tiers[tier];
  if (rule.mutationFloor !== null) {
    if (run.mutationScore === null || !Number.isFinite(run.mutationScore)) blockers.add('CHECK_UNAVAILABLE');
    else if (run.mutationScore < rule.mutationFloor) blockers.add('MUTATION_BELOW_FLOOR');
  }
  const verdicts = requirements.map(r => verdict(r, input));
  if (verdicts.some(v => v.items.some(i => i.outcome !== 'pass'))) blockers.add('UNTRACED_TEST');
  const signers = new Set<string>();
  for (const { body, envelope } of input.decisions ?? []) {
    const id = envelope.signatures[0]?.keyid,
      key = input.reviewers?.get(id);
    if (body.subject !== subject) {
      blockers.add('SIGNATURE_SUBJECT_MISMATCH');
      continue;
    }
    if (
      !key ||
      keyIdOf(key) !== id ||
      !body.meaning.trim() ||
      envelope.signatures.length !== 1 ||
      envelope.payloadType !== decisionType ||
      envelope.payload !== Buffer.from(canonicalJson(body)).toString('base64') ||
      !verifyEnvelope(envelope, new Map([[id, key]]))
    ) {
      blockers.add(body.kind === 'omission' ? 'UNSIGNED_OMISSION' : 'SIGNER_NOT_HUMAN');
      continue;
    }
    if (body.kind === 'review') signers.add(id);
    else {
      const omission = omissionSchema.safeParse(body.omission);
      if (!omission.success || omission.data.signedBy !== id || omission.data.changeId !== subject)
        blockers.add('UNSIGNED_OMISSION');
    }
  }
  const checks = blockers.size === 0 ? 'pass' : 'block';
  if (signers.size < rule.signatures) blockers.add('SIGNER_NOT_HUMAN');
  // A local key proves possession only. No code path in this profile authorizes a merge.
  return {
    subject,
    checks,
    blockers: [...blockers],
    release: 'blocked' as const,
    releaseReasons: ['LOCAL_RUNNER', 'HUMAN_CEREMONY_NOT_VERIFIED'],
    verdicts,
    limits,
  };
}
export type Gate = ReturnType<typeof evaluate>;

function verdict(r: Requirement, { trace, run }: Assessment): ItemVerdict {
  const matrix = trace.requirements.find(t => t.id === r.id);
  return {
    schema: 'jig.item-verdict/v1',
    changeId: run.subject.head,
    requirementId: r.id,
    requirementVersion: r.version,
    limits,
    items: r.items.map(item => {
      const tests = matrix?.items.find(i => i.id === item.id)?.tests ?? [];
      const pairs = run.pairs.filter(p => tests.some(t => t.path === p.path));
      const ok = tests.every(t =>
        pairs.some(
          p =>
            p.path === t.path &&
            p.red.result === 'fail' &&
            p.green.result === 'pass' &&
            p.red.tests.some(x => x.name === t.name && x.outcome === 'assertion') &&
            p.green.tests.some(x => x.name === t.name && x.outcome === 'pass'),
        ),
      );
      return {
        itemId: item.id,
        outcome: !tests.length || !pairs.length ? 'not-run' : ok ? 'pass' : 'fail',
        testCases: [...new Set(tests.flatMap(t => t.cases))],
        receiptDigests: pairs.flatMap(p => [canonicalDigest(p.red), canonicalDigest(p.green)]),
      };
    }),
  };
}
