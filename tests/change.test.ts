import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalDigest, digestOf } from '@opengxp/kit';
import { html as reviewHtml, render } from '@opengxp/jig-render';
import { verifyBundle } from '@opengxp/jig-bundle';
import { sampleRepository } from '../apps/cli/src/demo.ts';
import { collect, readChange, startChange } from '../apps/cli/src/controller.ts';
import { queryEvidence } from '../apps/cli/src/query.ts';

function cli(status: number, ...args: string[]) {
  const result = spawnSync(
    process.execPath,
    ['--no-deprecation', '--import', 'tsx', 'apps/cli/src/main.ts', ...args, '--json'],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, status, result.stderr || result.stdout);
  return JSON.parse(result.stdout || result.stderr);
}
const scope = {
  changeClass: 'defect',
  reason: 'Reject <blank> reasons',
  files: ['record.ts'],
  documents: ['docs/history.md'],
};

// @req JIG-FR-18 JIG-FR-19 JIG-FR-21
test('a change binds frozen scope to the verified offline review, independently of editable sidecars', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jig-change-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = sampleRepository(dir);
  const { repo, base, head } = input;
  const proposal = join(dir, 'scope.json'),
    file = join(dir, 'change.json'),
    out = join(dir, 'review');
  writeFileSync(proposal, JSON.stringify(scope));
  const trusted = ['--repo', repo.root, '--base', base, '--config', join(dir, 'trust.json'), '--trusted-local'];
  const { id, change } = cli(0, 'change', 'start', '--req', 'REQ-0001', '--input', proposal, '--out', file, ...trusted);
  assert.equal(change.baseline.result, 'pass');
  assert.equal(id, canonicalDigest(change));
  assert.equal(change.version, 1);
  const submit = ['bundle', '--head', head, '--out', out, '--change', file, ...trusted];
  assert.match(cli(2, ...submit).message, /--expect-change/);
  const pin = ['--expect-change', id];
  const result = cli(0, ...submit, ...pin);
  assert.equal(result.gate.release, 'blocked');
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert(html.includes('Reject &lt;blank&gt; reasons') && html.includes(id));
  const bundle = join(out, 'assessment.ink'),
    root = join(out, 'assessment-root.pem');
  writeFileSync(join(out, 'assessment.json'), '{}');
  const args = ['query', 'item', 'REQ-0001.1', '--bundle', bundle, '--trust-root', root, ...pin];
  const item = cli(0, ...args, '--expect-commit', head);
  assert.equal(item.subject, result.gate.subject);
  assert.equal(item.head, head);
  assert.equal(item.verdicts[0].outcome, 'pass');
  assert.equal(item.cases[0].testCase.id, 'TC-0001-01');
  assert.deepEqual(
    item.receipts.map((r: { result: string }) => r.result),
    ['fail', 'pass'],
  );
  assert.equal(cli(1, ...args, '--expect-commit', base).report.result, 'FAIL');
  assert.equal(verifyBundle(bundle, root, undefined, { change: input.pin }).status, 1);
  const { review } = verifyBundle(bundle, root, undefined, { change: id });
  assert(review);
  const copy = join(dir, 'rendered');
  cli(0, 'render', '--bundle', bundle, '--trust-root', root, ...pin, '--out', copy);
  const digest = digestOf(readFileSync(bundle));
  for (const name of ['requirement-1.html', 'urs.html', 'trace.json', 'index.html']) {
    const target = join(dir, 'stale-' + name);
    mkdirSync(target);
    writeFileSync(join(target, name), 'stale');
    assert.throws(() => render(target, review, true, digest), { code: 'EEXIST' });
    assert.deepEqual(readdirSync(target), [name]);
    assert.equal(readFileSync(join(target, name), 'utf8'), 'stale');
  }
  for (const name of ['index', 'urs', 'design', 'risk', 'rtm', 'test-report', 'vsr', 'requirement-1']) {
    const body = readFileSync(join(copy, name + '.html'), 'utf8');
    assert.equal(body, readFileSync(join(out, name + '.html'), 'utf8'));
    for (const stamp of [
      digest,
      review.checkpoint,
      'Release blocked',
      'Document approval pending',
      'What this run leaves open',
    ])
      assert(body.includes(stamp), name + ' missing ' + stamp);
  }
  const duplicate = structuredClone(review);
  const first = duplicate.assessment.registry.cases![0];
  duplicate.assessment.registry.cases = [
    first,
    { ...first, testCase: { ...first.testCase, id: 'TC-0001-02', expected: '<unlinked>' } },
  ];
  const unlinked = reviewHtml(duplicate, false);
  assert.match(unlinked, /&lt;unlinked&gt;<\/td><td>No trace link<\/td><td>Not run/);
  assert.doesNotMatch(unlinked, /<unlinked>/);
  assert.throws(() => queryEvidence(duplicate, 'case', 'TC-0001-02'), /No matching/);
  const { run, registry, trace } = duplicate.assessment;
  const sibling = registry.cases![1].testCase;
  const extra = structuredClone(run.pairs[0]);
  extra.path = sibling.file = 'acceptance/other.test.ts';
  extra.red.id = 'red:' + extra.path;
  extra.green.id = 'green:' + extra.path;
  run.pairs.push(extra);
  run.receipts.push(extra.red, extra.green);
  trace.tests.push({ ...trace.tests[0], path: extra.path, cases: [sibling.id] });
  const verdict = duplicate.gate.verdicts[0].items[0];
  verdict.testCases.push(sibling.id);
  verdict.receiptDigests.push(canonicalDigest(extra.red), canonicalDigest(extra.green));
  for (const [i, pair] of run.pairs.entries()) {
    const entry = registry.cases![i];
    const selected = queryEvidence(duplicate, 'case', entry.testCase.id);
    assert('cases' in selected);
    assert.deepEqual(selected.cases, [entry]);
    assert.deepEqual(selected.tests, [trace.tests[i]]);
    assert.deepEqual(selected.receipts, [pair.red, pair.green]);
    assert.deepEqual(selected.verdicts[0].testCases, [entry.testCase.id]);
    assert.deepEqual(selected.verdicts[0].receiptDigests, [canonicalDigest(pair.red), canonicalDigest(pair.green)]);
  }
  const together = queryEvidence(duplicate, 'item', 'REQ-0001.1');
  assert('cases' in together);
  assert.equal(together.cases?.length, 2);
  assert.equal(together.receipts.length, 4);
  for (const [kind, key] of [
    ['req', 'REQ-0001'],
    ['case', 'TC-0001-01'],
    ['receipt', 'baseline'],
    ['receipt', canonicalDigest(item.receipts[0])],
    ['change', head],
    ['change', id],
  ]) {
    const answer = queryEvidence(review, kind, key);
    assert.equal(answer.checkpoint, review.checkpoint);
    assert.equal(answer.release, 'blocked');
  }
  assert.throws(() => queryEvidence(review, 'item', 'REQ-0001.9'), /No matching/);
  assert.equal(
    cli(
      0,
      'recheck',
      'REQ-0001.1',
      ...trusted,
      '--head',
      head,
      '--bundle',
      bundle,
      '--trust-root',
      root,
      ...pin,
      '--out',
      join(dir, 'repeat.json'),
    ).reproduced,
    true,
  );
});

// @req JIG-FR-18 JIG-INV-15
test('opening checks reject unapproved, stale, failed, edited and out-of-scope changes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jig-scope-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = sampleRepository(dir);
  const { repo } = input;
  const file = join(dir, 'opening.json');
  const open = (proposal: unknown, id = 'REQ-0001') => startChange(input, 'unit.test.ts', false, id, proposal, file);
  assert.throws(() => open(scope, 'REQ-0002'), /Unknown or unapproved/);
  assert.throws(() => open({ ...scope, changeClass: 'documentation-only' }), /class unavailable/);
  for (const path of ['acceptance/reason.test.ts', 'unit.test.ts', '.jig/process.json', '../escape', 'src//record.ts'])
    assert.throws(() => open({ ...scope, files: [path] }), /protected files|repository-relative/);
  const { id } = open(scope);
  const change = readChange(file, id);
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...raw, receipt: { ...raw.receipt, stderr: 'different' } }));
  assert.throws(() => readChange(file, id), /Invalid opening/);
  raw.change.scope.files.push('extra.ts');
  writeFileSync(file, JSON.stringify(raw));
  assert.throws(() => readChange(file, id), /digest mismatch/);
  assert.throws(() => collect(input, undefined, true, change), /context no longer/);
  writeFileSync(join(repo.root, 'extra.ts'), 'throw Error("unplanned file")');
  assert.throws(() => collect(input, undefined, false, change), /clean checkout/);
  repo.git('add', '--', 'extra.ts');
  assert.throws(() => collect(input), /clean checkout/);
  repo.git('commit', '-m', 'Extra change');
  assert.throws(() => collect(input), /clean checkout/);
  assert.throws(
    () => collect({ ...input, head: repo.resolve('HEAD') }, undefined, false, change),
    /Outside declared file scope/,
  );
  writeFileSync(join(repo.root, 'record.ts'), 'export function canEdit() { return false; }');
  repo.git('add', '--', 'record.ts');
  repo.git('commit', '-m', 'Broken baseline');
  const failed = join(dir, 'failed.json');
  const result = startChange(
    { ...input, base: repo.resolve('HEAD') },
    'unit.test.ts',
    false,
    'REQ-0001',
    scope,
    failed,
  );
  assert.equal(result.change.baseline.result, 'fail');
  assert.throws(() => readChange(failed, result.id), /baseline did not pass/);
});
