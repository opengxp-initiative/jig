import { canonicalDigest } from '@opengxp/kit';
import type { Review } from '@opengxp/jig-bundle';
import { changeBlock } from '@opengxp/jig-harness';

// Only project a review returned by verifyBundle. Sidecars can be rewritten independently.
export function queryEvidence({ assessment, gate, checkpoint }: Review, kind: string, id: string) {
  const { run, registry, trace } = assessment;
  const { base, head, tree, change } = run.subject;
  const context = {
    schema: 'jig.query/v1',
    kind,
    id,
    subject: gate.subject,
    checkpoint,
    base,
    head,
    tree,
    changeDigest: change ? canonicalDigest(change) : null,
    checks: gate.checks,
    release: gate.release,
    limits: gate.limits,
  };
  if (kind === 'change' && (id === head || id === context.changeDigest))
    return {
      ...context,
      change,
      changed: run.changed,
      tier: assessment.tier,
      mutationScore: run.mutationScore,
      verdicts: gate.verdicts,
    };
  if (kind === 'receipt') {
    // A mutation can run against multiple files, so retain every matching observation.
    const receipts = run.receipts.filter(r => r.id === id || canonicalDigest(r) === id);
    if (receipts.length) return { ...context, receipts };
  }
  if (kind === 'case') {
    const entry = registry.cases?.find(e => e.testCase.id === id);
    if (!entry) changeBlock('No matching evidence in this bundle');
    const { file, verifies } = entry.testCase;
    const tests = trace.tests.filter(t => t.path === file && t.cases.includes(id));
    const pair = run.pairs.find(p => p.path === file);
    if (!pair || !tests.length) changeBlock('No matching evidence in this bundle');
    // Verdict outcomes belong to items. Limit their links to this case while
    // preserving the complete, file-level receipts for digest verification.
    const receipts = [pair.red, pair.green];
    const receiptDigests = receipts.map(r => canonicalDigest(r));
    const verdicts = gate.verdicts
      .flatMap(v => v.items)
      .filter(item => verifies.includes(item.itemId) && item.testCases.includes(id))
      .map(item => ({ ...item, testCases: [id], receiptDigests }));
    if (verdicts.length)
      return {
        ...context,
        verdicts,
        requirements: registry.requirements.filter(e => e.requirement.items.some(i => verifies.includes(i.id))),
        cases: [entry],
        tests,
        receipts,
      };
  }
  if (kind === 'req' || kind === 'item') {
    const verdicts = gate.verdicts.flatMap(v =>
      v.items.filter(item => (kind === 'req' ? v.requirementId === id : item.itemId === id)),
    );
    if (verdicts.length) {
      const items = new Set(verdicts.map(v => v.itemId));
      const cases = new Set(verdicts.flatMap(v => v.testCases));
      const receipts = new Set(verdicts.flatMap(v => v.receiptDigests));
      return {
        ...context,
        verdicts,
        requirements: registry.requirements.filter(e => e.requirement.items.some(i => items.has(i.id))),
        cases: registry.cases?.filter(e => cases.has(e.testCase.id)),
        tests: trace.tests.filter(t => t.requirements.some(r => items.has(r))),
        receipts: run.receipts.filter(r => receipts.has(canonicalDigest(r))),
      };
    }
  }
  changeBlock('No matching evidence in this bundle');
}
