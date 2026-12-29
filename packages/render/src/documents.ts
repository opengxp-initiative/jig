import { canonicalDigest } from '@opengxp/kit';
import type { Review } from '@opengxp/jig-bundle';
import type { Receipt } from '@opengxp/jig-harness';
import type { Requirement } from '@opengxp/jig-schema';

export const escape = (s: unknown) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
function table(labels: string[], rows: unknown[][]) {
  return (
    '<div class="scroll"><table><thead><tr>' +
    labels.map(x => '<th scope="col">' + escape(x) + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map(x => '<td>' + escape(x) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>'
  );
}

function observation(receipt: Receipt | undefined, name: string) {
  const found = receipt?.tests.filter(t => t.name === name) ?? [];
  if (!receipt || !found.length) return 'Not run';
  if (found.length !== 1 || found[0].skipped || receipt.result === 'unavailable' || receipt.result === 'not-run')
    return 'Unavailable';
  return found[0].outcome;
}

export function criteria({ assessment: { run, trace, registry } }: Review, requirement: Requirement) {
  const links = trace.requirements.find(r => r.id === requirement.id);
  return requirement.items
    .map(item => {
      const tests = links?.items.find(i => i.id === item.id)?.tests ?? [];
      const cases = registry.cases?.filter(c => c.testCase.verifies.includes(item.id)) ?? [];
      const rows = cases.flatMap(({ testCase: c, approved }) => {
        const columns = [
          c.id + ' / v' + c.version,
          approved ? 'Approved' : 'Unapproved',
          c.preconditions.join(' '),
          c.expected,
        ];
        const linked = tests.filter(t => t.cases.includes(c.id) && t.path === c.file);
        if (!linked.length) return [[...columns, 'No trace link', 'Not run']];
        return linked.map(t => {
          const pair = run.pairs.find(p => p.path === t.path);
          return [...columns, t.name, observation(pair?.red, t.name) + ' → ' + observation(pair?.green, t.name)];
        });
      });
      return (
        '<section><b>' +
        escape(item.id) +
        ' · ' +
        escape(item.statement) +
        '</b>' +
        (rows.length
          ? table(['Case', 'Registry', 'Start from', 'Expected behavior', 'Test', 'Baseline → candidate'], rows)
          : '<p>No case record is linked. Check the trace matrix for directly tagged tests.</p>') +
        '<p>Reviewer action · Reproduce the expected behavior with a different example. Record the observed result and any disagreement separately.</p></section>'
      );
    })
    .join('');
}

function scope({ assessment: { run } }: Review) {
  const { change } = run.subject;
  if (!change) return '<p>No prior file scope was recorded.</p>';
  return (
    '<h2>Declared change</h2>' +
    table(
      ['Scope', 'Retained value'],
      [
        ['Requirement', change.requirement + ' / v' + change.version],
        ['Class', change.scope.changeClass],
        ['Reason', change.scope.reason],
        ['Allowed files', change.scope.files.join(', ')],
        ['Changed files', run.changed.join(', ')],
        ['Documents to review', change.scope.documents.join(', ') || 'None declared'],
        ['Opening baseline', change.baseline.result + ' · ' + change.baseline.finishedAt],
        ['Opening receipt', change.baseline.receipt],
        ['Change digest', canonicalDigest(change)],
      ],
    )
  );
}

function traceMatrix({ gate, assessment: { trace } }: Review) {
  const items = gate.verdicts.flatMap(v => v.items);
  const passed = items.filter(i => i.outcome === 'pass').length;
  return (
    '<p>' +
    passed +
    ' of ' +
    items.length +
    ' items passed. Coverage is limited to the recorded requirements.</p>' +
    table(
      ['Item', 'Case', 'Acceptance test', 'Result', 'Receipt digests'],
      items.map(i => [
        i.itemId,
        i.testCases.join(', ') || 'None',
        trace.requirements
          .flatMap(r =>
            r.items
              .filter(x => x.id === i.itemId)
              .flatMap(x => x.tests.map(t => t.path + ':' + t.line + ' · ' + t.name)),
          )
          .join(', ') || 'No link',
        i.outcome,
        i.receiptDigests.join(' · ') || 'None',
      ]),
    ) +
    trace.problems.map(p => '<p>' + escape(p.message) + '</p>').join('')
  );
}

function testReport({ assessment: { run, process, tier } }: Review) {
  const floor = process.tiers[tier].mutationFloor;
  const percent = (n: number) => (n * 100).toFixed(1) + '%';
  const score = run.mutationScore === null ? 'Unavailable' : percent(run.mutationScore);
  return (
    '<p>The baseline acceptance test must fail by assertion. A killed mutant also appears as a failure. Changed-line mutation score · ' +
    score +
    ' · Required floor · ' +
    (floor === null ? 'None' : percent(floor)) +
    '</p>' +
    (run.receipts.length
      ? table(
          ['Run', 'Commit', 'Observed', 'Evidence', 'Receipt digest'],
          run.receipts.map(r => [
            r.id,
            r.commit.slice(0, 12),
            r.result,
            r.tests.map(t => t.message ?? t.name).join(' · ') || 'No test report',
            canonicalDigest(r),
          ]),
        )
      : '<p>No receipts were produced.</p>')
  );
}

function summary(review: Review) {
  const { gate, assessment, checkpoint } = review;
  const { change, environment, ...revision } = assessment.run.subject;
  return (
    scope(review) +
    '<p>Release remains blocked. ' +
    escape([...gate.blockers, ...gate.releaseReasons].join(', ')) +
    '</p>' +
    table(
      ['Revision', 'Identifier'],
      Object.entries({
        base: revision.base,
        baseTree: revision.baseTree,
        head: revision.head,
        tree: revision.tree,
        acceptance: revision.acceptance,
        unit: revision.unit,
        unitDigest: revision.unitDigest,
        environment: environment.image,
        profile: environment.tools.profile,
        reporter: environment.tools.reporter,
        decision: gate.subject,
        checkpoint,
        process: canonicalDigest(assessment.process),
        registry: canonicalDigest(assessment.registry),
      }),
    )
  );
}

export type Page = { file: string; title: string; body: string };
export function documents(review: Review) {
  const {
    assessment: { requirements, registry, process, tier },
  } = review;
  const details: Page[] = requirements.map((r, i) => {
    const approved = registry.requirements.find(
      e => e.requirement.id === r.id && e.requirement.version === r.version,
    )?.approved;
    return {
      file: 'requirement-' + (i + 1) + '.html',
      title: r.id + ' / v' + r.version + ' · ' + r.title,
      body:
        table(
          ['Requirement record', 'Value'],
          [
            ['Registry', approved ? 'Approved' : 'Unapproved'],
            ['Risk tier', r.tier],
            ['Rationale', r.tierRationale],
            ['Clauses', r.links.clauses.join(' · ')],
            ['Mode', r.mode],
            ['Requirement digest', canonicalDigest(r)],
          ],
        ) + criteria(review, r),
    };
  });
  const urs = details
    .map(
      (page, i) =>
        '<section><a href="' +
        page.file +
        '">' +
        escape(page.title) +
        '</a>' +
        requirements[i].items.map(item => '<p>' + escape(item.id) + ' — ' + escape(item.statement) + '</p>').join('') +
        '</section>',
    )
    .join('');
  const design =
    '<p>No separate functional or design specification was produced. These are the recorded process and risk links. Resolve design coverage in the source records.</p>' +
    table(
      ['Requirement', 'Process link', 'Risk link', 'Clauses'],
      requirements.map(r => [r.id, r.links.process ?? 'None', r.links.risk ?? 'None', r.links.clauses.join(' · ')]),
    );
  const risk =
    '<p>Applied tier ' +
    escape(tier) +
    ' · ' +
    escape(process.id) +
    ' / v' +
    escape(process.version) +
    '</p>' +
    table(
      ['Requirement', 'Tier', 'Rationale', 'QA record'],
      requirements.map(r => [
        r.id,
        r.tier,
        r.tierRationale,
        registry.requirements.find(e => e.requirement.id === r.id)?.approved ? 'Approved in registry' : 'Unapproved',
      ]),
    );
  const views: Page[] = [
    { file: 'urs.html', title: 'User requirements specification', body: urs },
    { file: 'design.html', title: 'Functional and design mapping', body: design },
    { file: 'risk.html', title: 'Risk assessment', body: risk },
    { file: 'rtm.html', title: 'Requirements traceability matrix', body: traceMatrix(review) },
    { file: 'test-report.html', title: 'Test report', body: testReport(review) },
    { file: 'vsr.html', title: 'Validation summary report', body: summary(review) },
  ];
  return { views, details };
}
