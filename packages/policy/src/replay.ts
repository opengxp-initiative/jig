import { canonicalDigest, canonicalJson, digestOf } from '@opengxp/kit';
import { observations, protectedFiles, type Receipt } from '@opengxp/jig-harness';
import { scanTrace } from '@opengxp/jig-trace';
import type { Assessment } from './index.ts';

function equal(a: unknown, b: unknown) {
  return canonicalJson(a) === canonicalJson(b);
}

// The reader has the signed bytes, not the original runner. Reject internal contradictions
// before interpreting red, green and killed-mutant outcomes as positive evidence.
export function reconcile({ run, trace, registry, requirements }: Assessment): boolean {
  const { subject, sources, pairs, mutationPlan, mutationRuns, receipts } = run;
  if (
    !equal(
      registry.requirements.map(x => x.requirement),
      requirements,
    ) ||
    !equal(scanTrace({ ...registry, files: sources }), trace) ||
    !equal(protectedFiles(run.changed, subject.unit), run.protectedChanges) ||
    canonicalDigest(sources) !== subject.acceptance ||
    !equal(
      sources.map(s => s.path),
      pairs.map(p => p.path),
    )
  )
    return false;

  let position = 0;
  function check(r: Receipt | undefined, id: string, file: string, digest: string, base: boolean) {
    const observed = receipts[position++];
    if (
      !r ||
      !observed ||
      !equal(observed, r) ||
      r.id !== id ||
      r.commit !== (base ? subject.base : subject.head) ||
      r.tree !== (base ? subject.baseTree : subject.tree) ||
      r.testDigest !== digest ||
      !equal(r.argv, ['node', '--test', '--test-reporter=<jig>/reporter.mjs', file]) ||
      !(Date.parse(r.startedAt) <= Date.parse(r.finishedAt)) ||
      r.result !== observations(r.tests, r.exitCode)
    )
      return false;
    try {
      return equal(JSON.parse(r.stdout), r.tests);
    } catch {
      return false;
    }
  }
  if (
    !check(receipts[0], 'baseline', subject.unit, subject.unitDigest, true) ||
    !check(receipts[1], 'unit', subject.unit, subject.unitDigest, false)
  )
    return false;
  for (const [i, pair] of pairs.entries()) {
    const digest = digestOf(sources[i].source);
    if (
      !check(pair.red, 'red:' + pair.path, pair.path, digest, true) ||
      !check(pair.green, 'green:' + pair.path, pair.path, digest, false)
    )
      return false;
  }
  let index = 0,
    killed = 0;
  if (new Set(mutationPlan).size !== mutationPlan.length || mutationPlan.length > 32) return false;
  for (const id of mutationPlan) {
    for (const { path, source } of sources) {
      const probe = mutationRuns[index++];
      if (
        !probe ||
        !run.changed.includes(probe.path) ||
        id !== 'mutation:' + probe.path + ':' + probe.line + ':' + probe.operator ||
        !check(probe.receipt, id, path, digestOf(source), false)
      )
        return false;
      const names = trace.tests
        .filter(t => t.path === path)
        .map(t => t.name)
        .sort();
      if (!equal(names, probe.receipt.tests.map(t => t.name).sort())) return false;
      if (probe.receipt.result === 'fail') {
        killed++;
        break;
      }
      if (probe.receipt.result !== 'pass') return false;
    }
  }
  return (
    index === mutationRuns.length &&
    position === receipts.length &&
    run.mutationScore === (mutationPlan.length ? killed / mutationPlan.length : null)
  );
}
