import { canonicalDigest } from '@opengxp/kit';
import { evaluate, type Assessment } from '@opengxp/jig-policy';
import type { Review } from '@opengxp/jig-bundle';

// Check the whole change again. An item selection controls presentation, never test selection.
export function compareItem(original: Review, fresh: Assessment, itemId: string) {
  const gate = evaluate(fresh);
  const find = (g: typeof gate) => g.verdicts.flatMap(v => v.items).find(i => i.itemId === itemId);
  const before = find(original.gate),
    after = find(gate);
  if (!before) throw Error('Unknown requirement item');
  const fingerprint = (a: Assessment) =>
    canonicalDigest({
      subject: a.run.subject,
      registry: a.registry,
      process: a.process,
      trace: a.trace,
      changes: a.run.changed,
      mutants: a.run.mutationPlan,
      tier: a.tier,
    });
  const sameContext = fingerprint(original.assessment) === fingerprint(fresh);
  const reproduced =
    sameContext &&
    gate.checks === 'pass' &&
    before.outcome === 'pass' &&
    after?.outcome === 'pass' &&
    canonicalDigest(before.testCases) === canonicalDigest(after.testCases);
  return {
    schema: 'jig.recheck/v1',
    itemId,
    sameContext,
    reproduced,
    release: 'blocked',
    original: { checkpoint: original.checkpoint, subject: original.gate.subject, item: before },
    repeat: { subject: gate.subject, item: after ?? null, blockers: gate.blockers, receipts: fresh.run.receipts },
  };
}
