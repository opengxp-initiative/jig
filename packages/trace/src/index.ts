import { digestOf, type Requirement, type TestCase } from '../../schema/src/index.ts';
import { findTests } from './syntax.ts';

export type TraceInput = {
  files: readonly { path: string; source: string }[];
  requirements: readonly { requirement: Requirement; approved: boolean }[];
  cases?: readonly { testCase: TestCase; approved: boolean }[];
  mode?: 'controlled' | 'exploratory';
};

export type TraceProblemCode =
  | 'UNTRACED_TEST'
  | 'UNKNOWN_REQUIREMENT'
  | 'UNAPPROVED_REQUIREMENT'
  | 'UNKNOWN_TEST_CASE'
  | 'UNAPPROVED_TEST_CASE'
  | 'TEST_CASE_MISMATCH'
  | 'ORPHAN_REQUIREMENT'
  | 'INVALID_TEST_SOURCE';

export type TraceProblem = {
  code: TraceProblemCode;
  message: string;
  path?: string;
  line?: number;
  id?: string;
};

export type TraceTest = {
  path: string;
  line: number;
  name: string;
  requirements: string[];
  cases: string[];
};

export type TraceMatrix = {
  result: 'pass' | 'fail' | 'not-run';
  problems: TraceProblem[];
  tests: TraceTest[];
  requirements: {
    id: string;
    version: number;
    tier: Requirement['tier'];
    approved: boolean;
    tests: TraceTest[];
    items: { id: string; tests: TraceTest[] }[];
  }[];
};

export function scanTrace(input: TraceInput): TraceMatrix {
  return new TraceScan(input).build();
}

class TraceScan {
  readonly #problems: TraceProblem[] = [];
  readonly #tests: TraceTest[] = [];
  readonly #requirements: Map<string, TraceInput['requirements'][number]>;
  readonly #cases: Map<string, NonNullable<TraceInput['cases']>[number]>;
  readonly #controlled: boolean;

  constructor(private readonly input: TraceInput) {
    this.#requirements = new Map(input.requirements.map(entry => [entry.requirement.id, entry]));
    this.#cases = new Map(input.cases?.map(entry => [entry.testCase.id, entry]));
    if (this.#requirements.size !== input.requirements.length || this.#cases.size !== (input.cases?.length ?? 0))
      throw new Error('Trace inputs must contain one version per requirement or test-case ID');
    this.#controlled = input.mode !== 'exploratory';
  }

  build(): TraceMatrix {
    for (const file of [...this.input.files].sort((left, right) => compare(left.path, right.path))) this.scanFile(file);
    const requirements = [...this.#requirements.values()]
      .sort((left, right) => compare(left.requirement.id, right.requirement.id))
      .map(entry => this.requirementRows(entry));
    const result = this.#problems.length ? 'fail' : this.#tests.length ? 'pass' : 'not-run';
    return { result, problems: this.#problems, requirements, tests: this.#tests };
  }

  private scanFile({ path, source }: TraceInput['files'][number]) {
    const { tests, errors } = findTests(path, source);
    if (errors.length) {
      this.#problems.push(...errors.map(message => ({ code: 'INVALID_TEST_SOURCE' as const, path, message })));
      return;
    }
    const testDigest = digestOf(source);
    for (const { line, name, tags } of tests) {
      const test: TraceTest = { path, line, name, requirements: [], cases: [] };
      this.#tests.push(test);
      if (tags.length === 0) this.problem('UNTRACED_TEST', test, 'Test has no @verifies or @case tag');
      const direct = new Set(tags.filter(tag => tag.type === 'requirement').map(tag => tag.id));
      for (const id of direct) this.traceRequirement(test, id);
      for (const id of new Set(tags.filter(tag => tag.type === 'case').map(tag => tag.id)))
        this.traceCase(test, id, testDigest, direct);
      this.checkRequiredCases(test);
      test.requirements.sort(compare);
      test.cases.sort(compare);
    }
  }

  private traceRequirement(test: TraceTest, id: string) {
    const entry = this.#requirements.get(baseRequirement(id));
    if (!entry || (id !== entry.requirement.id && !entry.requirement.items.some(item => item.id === id))) {
      this.problem('UNKNOWN_REQUIREMENT', test, `Unknown requirement reference ${id || '(empty tag)'}`, id);
      return false;
    }
    if (this.#controlled && !entry.approved) {
      this.problem('UNAPPROVED_REQUIREMENT', test, `Requirement ${entry.requirement.id} is unapproved`, id);
      return false;
    }
    if (!test.requirements.includes(id)) test.requirements.push(id);
    return true;
  }

  private traceCase(test: TraceTest, id: string, testDigest: string, direct: Set<string>) {
    const entry = this.#cases.get(id);
    if (!entry) {
      this.problem('UNKNOWN_TEST_CASE', test, `Unknown test case reference ${id || '(empty tag)'}`, id);
      return;
    }
    const { testCase, approved } = entry;
    if (
      testCase.file !== test.path ||
      testCase.testDigest !== testDigest ||
      [...direct].some(
        id =>
          testCase.verifies.some(item => baseRequirement(item) === baseRequirement(id)) &&
          id.includes('.') &&
          !testCase.verifies.includes(id),
      )
    ) {
      this.problem('TEST_CASE_MISMATCH', test, `Test path, digest or item links differ from case ${id}`, id);
      return;
    }

    const tier = this.#requirements.get(baseRequirement(testCase.verifies[0]))?.requirement.tier;
    if (this.#controlled && !approved && tier !== undefined && tier >= 2) {
      this.problem('UNAPPROVED_TEST_CASE', test, `Test case ${id} requires QA approval at tier ${tier}`, id);
      return;
    }
    test.cases.push(id);
    for (const item of testCase.verifies) if (!direct.has(item)) this.traceRequirement(test, item);
  }

  private checkRequiredCases(test: TraceTest) {
    if (!this.#controlled) return;
    for (const id of test.requirements) {
      const requirement = this.#requirements.get(baseRequirement(id))!.requirement;
      if (requirement.tier < 2) continue;
      const linked = test.cases.some(caseId =>
        this.#cases.get(caseId)?.testCase.verifies.some(item => {
          return item === id || (id === requirement.id && baseRequirement(item) === id);
        }),
      );
      if (!linked)
        this.problem(
          'UNAPPROVED_TEST_CASE',
          test,
          `Tier ${requirement.tier} reference ${id} needs an approved test case`,
          id,
        );
    }
  }

  private requirementRows({ requirement, approved }: TraceInput['requirements'][number]) {
    const { id, version, tier } = requirement;
    const tests = this.#tests.filter(test => test.requirements.some(reference => baseRequirement(reference) === id));
    if (approved && tier >= 1 && tests.length === 0) {
      this.#problems.push({ code: 'ORPHAN_REQUIREMENT', id, message: `Approved requirement ${id} has no tests` });
    }
    return {
      id,
      version,
      tier,
      approved,
      tests,
      items: requirement.items.map(item => ({
        id: item.id,
        tests: tests.filter(test => test.requirements.includes(item.id)),
      })),
    };
  }

  private problem(code: TraceProblemCode, { path, line }: TraceTest, message: string, id?: string) {
    this.#problems.push({ code, path, line, id, message });
  }
}

function baseRequirement(id: string) {
  return id.split('.')[0];
}

function compare(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}
