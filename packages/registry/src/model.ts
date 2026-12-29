import {
  canonicalDigest,
  requirementApprovalDigest,
  requirementSchema,
  testCaseSchema,
  type Requirement,
  type TestCase,
} from '../../schema/src/index.ts';

export class RegistryError extends Error {
  constructor(
    readonly code: 'UNAPPROVED_REQUIREMENT' | 'UNAPPROVED_TEST_CASE' | 'INVALID_REGISTRY' | 'GIT_UNAVAILABLE',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'RegistryError';
  }
}

export type RequirementInput = Omit<Requirement, 'schema' | 'id' | 'version' | 'items'> & {
  items: readonly (string | Requirement['items'][number])[];
};
export type TestCaseInput = Omit<TestCase, 'schema' | 'id' | 'version' | 'testDigest'>;
export type RegistryEntry<K extends 'requirement' | 'testCase'> = {
  digest: string;
  approved: boolean;
  reason?: string;
  code?: RegistryError['code'];
} & (K extends 'requirement' ? { requirement: Requirement } : { testCase: TestCase });

export const REQUIREMENTS = '.jig/requirements';
export const TEST_CASES = '.jig/test-cases';
export const COUNTER_PATH = `${REQUIREMENTS}/counter.json`;
export const RECORDS = '.jig/records';

export function makeRequirement(id: string, version: number, input: RequirementInput): Requirement {
  return parseRequirement({
    ...input,
    id,
    version,
    schema: 'jig.requirement/v1',
    items: input.items.map((item, index) =>
      typeof item === 'string' ? { id: `${id}.${index + 1}`, statement: item } : item,
    ),
  });
}

export function parseRequirement(value: unknown): Requirement {
  const requirement = requirementSchema.parse(value);
  const items = new Set<string>();
  for (const { id, statement } of requirement.items) {
    if (!id.startsWith(`${requirement.id}.`) || !/^[1-9]\d*$/.test(id.split('.')[1]) || items.has(id))
      throw new RegistryError('INVALID_REGISTRY', `Invalid or duplicated requirement item ${id}`);
    const sentences = statement.trim().split(/[.!?]\s+(?=[A-Z])/);
    if (sentences.length > 1 || /\b(?:and|or)\s+(?:the system )?(?:shall|must|should)\b/i.test(statement))
      throw new RegistryError('INVALID_REGISTRY', `Requirement item ${id} must state one observable outcome`);
    if (
      statement.trim().split(/\s+/).length < 3 ||
      /\b(?:tbd|to be determined|as appropriate|user[- ]friendly|etc\.)\b/i.test(statement)
    )
      throw new RegistryError('INVALID_REGISTRY', `Requirement item ${id} must have a testable statement`);
    items.add(id);
  }
  return requirement;
}

export function parseCase(value: unknown): TestCase {
  const testCase = testCaseSchema.parse(value);
  const id = requirementForCase(testCase.id);
  if (
    new Set(testCase.verifies).size !== testCase.verifies.length ||
    testCase.verifies.some(item => !item.startsWith(`${id}.`))
  )
    throw new RegistryError('INVALID_REGISTRY', `Test case ${testCase.id} must name distinct items of ${id}`);
  validateRepoPath(testCase.file);
  return testCase;
}

export function validateRepoPath(file: string) {
  if (
    /[\\:\0-\x1f\x7f]/.test(file) ||
    file.split('/').some(part => !part || part === '.' || part === '..' || part === '.git')
  )
    throw new RegistryError('INVALID_REGISTRY', `Invalid repository path ${JSON.stringify(file)}`);
}

export function requirementForCase(id: string) {
  return `REQ-${id.split('-')[1]}`;
}

export function registryDigest(object: Requirement | TestCase) {
  return object.schema === 'jig.requirement/v1' ? requirementApprovalDigest(object) : canonicalDigest(object);
}

export function versionedPath(root: string, id: string, version: number) {
  return `${root}/${id}/v${version}.json`;
}

export function requireMatchesPath(object: Requirement | TestCase, id: string, version: number) {
  if (object.id !== id || object.version !== version)
    throw new RegistryError('INVALID_REGISTRY', `Document identity does not match path for ${id}@v${version}`);
}
