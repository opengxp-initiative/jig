import { canonicalDigest, canonicalJson, digestOf } from '@opengxp/kit';
import { payloadOf, predicateType } from '@opengxp/ink-format';
import { checkOpening, checkScope, protectedFiles } from '@opengxp/jig-harness';
import type { Review } from './index.ts';

// The controller may sign a well-formed record and still attach the wrong review.
// Require exact agreement with every observation rendered for the recipient.
export function matchEvidence(files: Map<string, Uint8Array>, review: Review, trail: string, timestampTrust?: string) {
  const timeRoot = files.get('trust/trusted_root.json');
  if (timestampTrust !== undefined && (!timeRoot || digestOf(timeRoot) !== timestampTrust))
    throw Error('Unexpected timestamp trust document');
  const { run, requirements, trace, process, tier } = review.assessment;
  const { subject: revision } = run;
  const opening = revision.change;
  if (opening !== undefined) {
    const entry = review.assessment.registry.requirements.find(e => e.requirement.id === opening.requirement);
    if (!entry?.approved || !process.changeClasses.includes(opening.scope.changeClass))
      throw Error('Unsupported or unapproved change');
    checkOpening(opening, {
      requirement: entry.requirement.id,
      version: entry.requirement.version,
      base: revision.base,
      baseTree: revision.baseTree,
      process: canonicalDigest(process),
      registry: canonicalDigest(review.assessment.registry),
      environment: canonicalDigest(revision.environment),
      unit: revision.unit,
      unitDigest: revision.unitDigest,
      acceptance: revision.acceptance,
    });
    checkScope(opening.scope, protectedFiles(opening.scope.files, revision.unit), run.changed);
  }
  const rows = [...files]
    .filter(([p]) => p.startsWith('records/'))
    .map(([, bytes]) => {
      const statement = JSON.parse(Buffer.from(payloadOf(JSON.parse(Buffer.from(bytes).toString()))).toString());
      return { statement, digest: digestOf(bytes) };
    })
    .sort((a, b) => a.statement.predicate.header.trail.seq - b.statement.predicate.header.trail.seq);
  let index = 0;
  function requireEqual(a: unknown, b: unknown) {
    if (canonicalJson(a) !== canonicalJson(b)) throw new Error('Review differs from signed observations');
  }
  function next(kind: 'change-record' | 'check-receipt' | 'requirement-verification', digest: Record<string, string>) {
    const row = rows[index++];
    requireEqual(row.statement.predicateType, predicateType(kind));
    requireEqual(row.statement.subject, [{ name: 'jig-local', digest }]);
    requireEqual(row.statement.predicate.header.trail.seq, index);
    return row.statement.predicate;
  }
  const subject = { gitCommit: run.subject.head, gitTree: run.subject.tree, sha256: review.gate.subject.slice(7) };
  const change = next('change-record', subject);
  requireEqual(change.impactAssessment.text, canonicalDigest(review));
  requireEqual(change.changeId, run.subject.head);
  requireEqual(change.base.gitCommit, run.subject.base);
  requireEqual(change.mode, 'exploratory');
  requireEqual(change.tier, tier);
  const refs = requirements.map(r => ({ id: r.id, version: r.version, digest: canonicalDigest(r) }));
  requireEqual(change.requirements, refs);
  const ids = run.receipts.map(r => {
    const record = next('check-receipt', { gitCommit: r.commit, gitTree: r.tree });
    requireEqual(record.environment, run.subject.environment);
    requireEqual(record.check, { id: r.id, kind: 'test' });
    requireEqual(record.command, { argv: r.argv, cwdTree: r.tree });
    requireEqual(record.outputs, {
      stdout: digestOf(r.stdout),
      stderr: digestOf(r.stderr),
      artifacts: [canonicalDigest(r), digestOf(trail)],
    });
    for (const field of ['startedAt', 'finishedAt', 'exitCode', 'result'] as const)
      requireEqual(record[field], r[field]);
    return rows[index - 1].digest;
  });
  for (const ref of refs) {
    const tests = trace.requirements.find(t => t.id === ref.id)?.tests ?? [];
    const pairs = run.pairs.filter(p => tests.some(t => t.path === p.path));
    // A protected-file refusal has no test observations or verification record to replay.
    if (review.gate.checks === 'block' && run.protectedChanges.length && !pairs.length) continue;
    const record = next('requirement-verification', subject);
    requireEqual(record.requirement, ref);
    requireEqual(record.receipts, ids);
    requireEqual(record.factoryConfig, { id: process.id, digest: canonicalDigest(process) });
    requireEqual(record.riskTier, tier);
    requireEqual(record.result, review.gate.checks === 'pass' ? 'pass' : 'fail');
    requireEqual(
      record.tests,
      pairs.map(p => ({ id: p.path, baseline: p.red.result, candidate: p.green.result, log: canonicalDigest(p) })),
    );
    requireEqual(record.mutation?.score ?? null, run.mutationScore);
  }
  requireEqual(index, rows.length);
}
