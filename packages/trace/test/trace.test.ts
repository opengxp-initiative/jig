import assert from 'node:assert/strict';
import test from 'node:test';
import { digestOf, type Requirement, type TestCase } from '../../schema/src/index.ts';
import { scanTrace } from '../src/index.ts';

// @req JIG-FR-05 JIG-INV-07
test('CT-08 distinguishes untraced tests, unknown IDs, and unapproved drafts', () => {
  const report = scanTrace({
    requirements: [entry('REQ-0001', true), entry('REQ-0002', false)],
    files: [
      {
        path: 'acceptance/trace.test.ts',
        source: [
          "import { test as verify } from 'node:test';",
          "verify('no tag', () => { const literal = '@verifies REQ-0001'; });",
          '// @verifies REQ-0001.99',
          "verify('unknown item', () => {});",
          '// @verifies REQ-0002.1',
          "verify('draft', () => {});",
          '// @verifies REQ-0001.1',
          "verify('approved', () => {});",
        ].join('\n'),
      },
    ],
  });
  assert.equal(report.result, 'fail');
  assert.deepEqual(
    report.problems.map(({ code, line }) => [code, line]),
    [
      ['UNTRACED_TEST', 2],
      ['UNKNOWN_REQUIREMENT', 4],
      ['UNAPPROVED_REQUIREMENT', 6],
    ],
  );
  assert.equal(report.requirements[0].items[0].tests[0].name, 'approved');
  assert.deepEqual(report.requirements[1].tests, []);
});

// @req JIG-FR-05 JIG-INV-07
test('traces tier 2 tests through QA-approved cases bound to source bytes and items', () => {
  const path = 'acceptance/with-case.test.ts';
  const source = [
    "describe('release checks', () => {",
    '  /** @verifies REQ-0001.1 @case TC-0001-01 */',
    "  test.each([1, 2])('rejects request %d', () => {});",
    "  test('case only', () => {",
    '    // @case TC-0001-01',
    '  });',
    '});',
  ].join('\n');
  const requirements = [entry('REQ-0001', true, 2)];
  const testCase: TestCase = {
    schema: 'jig.test-case/v1',
    id: 'TC-0001-01',
    version: 1,
    verifies: ['REQ-0001.1'],
    file: path,
    testDigest: digestOf(source),
    kind: 'scripted',
    expected: 'An unauthorized request fails.',
    preconditions: [],
  };
  const pass = scanTrace({ files: [{ path, source }], requirements, cases: [{ testCase, approved: true }] });
  assert.equal(pass.result, 'pass');
  assert.deepEqual(
    pass.tests.map(test => [test.name, test.cases]),
    [
      ['rejects request %d', ['TC-0001-01']],
      ['case only', ['TC-0001-01']],
    ],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(pass)), pass);

  const changed = scanTrace({
    files: [{ path, source: source + '\n' }],
    requirements,
    cases: [{ testCase, approved: true }],
  });
  assert.equal(changed.result, 'fail');
  assert.ok(changed.problems.some(problem => problem.code === 'TEST_CASE_MISMATCH'));
  const unapproved = scanTrace({ files: [{ path, source }], requirements, cases: [{ testCase, approved: false }] });
  assert.equal(unapproved.result, 'fail');
  assert.ok(unapproved.problems.some(problem => problem.code === 'UNAPPROVED_TEST_CASE'));
});

// @req JIG-FR-05 JIG-INV-02 JIG-INV-07
test('blocks uncovered requirements and parse failures without passing an empty run', () => {
  const requirements = [entry('REQ-0001', true)];
  const orphaned = scanTrace({ requirements, files: [] });
  assert.equal(orphaned.result, 'fail');
  assert.equal(orphaned.problems[0].code, 'ORPHAN_REQUIREMENT');

  const invalid = scanTrace({ requirements, files: [{ path: 'bad.test.ts', source: 'test(, callback)' }] });
  assert.equal(invalid.result, 'fail');
  assert.equal(invalid.problems[0].code, 'INVALID_TEST_SOURCE');
  assert.equal(scanTrace({ requirements: [], files: [] }).result, 'not-run');
});

// @req JIG-FR-05 JIG-INV-07
test('keeps test tags on their own declaration and distinguishes exploratory draft references', () => {
  const report = scanTrace({
    mode: 'exploratory',
    requirements: [entry('REQ-0001', false)],
    files: [
      {
        path: 'acceptance/trace.test.ts',
        source: [
          '// @verifies REQ-0001.1',
          "test('draft item', () => {});",
          '// @verifies REQ-0001',
          '',
          "test('detached comment', () => {});",
        ].join('\n'),
      },
    ],
  });
  assert.deepEqual(
    report.tests.map(test => test.requirements),
    [['REQ-0001.1'], []],
  );
  assert.deepEqual(
    report.problems.map(({ code, line }) => [code, line]),
    [['UNTRACED_TEST', 5]],
  );
});

function entry(id: string, approved: boolean, tier: Requirement['tier'] = 1) {
  const requirement: Requirement = {
    schema: 'jig.requirement/v1',
    id,
    version: 1,
    title: 'Release authorization',
    items: [{ id: `${id}.1`, statement: 'The endpoint rejects an unauthorized request.' }],
    tier,
    tierRationale: 'The result determines whether a release is authorized.',
    links: { clauses: ['demo'] },
    mode: 'controlled',
  };
  return { requirement, approved };
}
