import { canonicalJson, digestOf } from '@opengxp/kit';
import type { Signer } from '@opengxp/ink-format';
import {
  reqId,
  requirementCounterSchema,
  testCaseId,
  type Requirement,
  type TestCase,
} from '../../schema/src/index.ts';
import {
  approvalError,
  recordPath,
  signRequirementCounter,
  verifyRegistryApproval,
  verifyRequirementCounter,
  type RegistryTrust,
} from './approvals.ts';
import { RegistryGit } from './git.ts';
import { COUNTER_SIGNATURE_PATH, latestVersion, RegistryInventory } from './inventory.ts';
import {
  COUNTER_PATH,
  REQUIREMENTS,
  TEST_CASES,
  RegistryError,
  makeRequirement,
  parseCase,
  parseRequirement,
  registryDigest,
  requireMatchesPath,
  requirementForCase,
  versionedPath,
  type RegistryEntry,
  type RequirementInput,
  type TestCaseInput,
} from './model.ts';

export { registryApprovalRequest, signRequirementCounter, type RegistryTrust } from './approvals.ts';
export { RegistryError, type RegistryEntry, type RequirementInput, type TestCaseInput } from './model.ts';

export type RegistryOptions = { repository: string; allowedSignersFile: string; trust: RegistryTrust };
export type RegistryWrite = { gitSigningKey: string };
export type RequirementAllocation = RegistryWrite & { counterSigner: Signer };
export type RegistryApproval = RegistryWrite & { records: readonly Uint8Array[] };

const encoder = new TextEncoder();
type Document = Requirement | TestCase;

export class GitRegistry {
  readonly #git: RegistryGit;
  readonly #trust: RegistryTrust;
  readonly #inventory: RegistryInventory;

  constructor(options: RegistryOptions) {
    this.#git = new RegistryGit(options.repository, options.allowedSignersFile);
    this.#trust = options.trust;
    this.#inventory = new RegistryInventory(this.#git, this.#trust);
  }

  createRequirement(input: RequirementInput, options: RequirementAllocation): Requirement {
    return this.#git.withWriteLock(() => {
      const commit = this.#git.resolveCommit('HEAD');
      const nextId = this.#inventory.readCounter(commit);
      const requirement = makeRequirement(requirementId(nextId), 1, input);
      const counter = requirementCounterSchema.parse({ schema: 'jig.requirement-counter/v1', nextId: nextId + 1 });
      const envelope = signRequirementCounter(counter, options.counterSigner);
      verifyRequirementCounter(counter, envelope, this.#trust);
      this.writeDraft(
        requirement,
        options,
        new Map([
          [COUNTER_PATH, jsonBytes(counter)],
          [COUNTER_SIGNATURE_PATH, envelope],
        ]),
      );
      return requirement;
    });
  }

  reviseRequirement(id: string, input: RequirementInput, options: RegistryWrite): Requirement {
    return this.#git.withWriteLock(() => {
      const files = this.#inventory.files(this.#git.resolveCommit('HEAD'), REQUIREMENTS);
      const requirement = makeRequirement(reqId.parse(id), latestVersion(files, id) + 1, input);
      this.writeDraft(requirement, options);
      return requirement;
    });
  }

  createTestCase(requirementId: string, input: TestCaseInput, options: RegistryWrite): TestCase {
    return this.#git.withWriteLock(() => {
      const commit = this.#git.resolveCommit('HEAD');
      const prefix = `TC-${reqId.parse(requirementId).slice(4)}-`;
      const occupied = [...this.#inventory.files(commit, TEST_CASES).keys()].filter(id => id.startsWith(prefix));
      const nextId = Math.max(0, ...occupied.map(id => Number(id.slice(prefix.length)))) + 1;
      const testCase = this.makeTestCase(commit, `${prefix}${String(nextId).padStart(2, '0')}`, 1, input);
      this.writeDraft(testCase, options);
      return testCase;
    });
  }

  reviseTestCase(id: string, input: TestCaseInput, options: RegistryWrite): TestCase {
    return this.#git.withWriteLock(() => {
      const commit = this.#git.resolveCommit('HEAD');
      const testCase = this.makeTestCase(
        commit,
        testCaseId.parse(id),
        latestVersion(this.#inventory.files(commit, TEST_CASES), id) + 1,
        input,
      );
      this.writeDraft(testCase, options);
      return testCase;
    });
  }

  approveRequirement(id: string, version: number, options: RegistryApproval) {
    return this.approve(REQUIREMENTS, reqId.parse(id), version, options);
  }

  approveTestCase(id: string, version: number, options: RegistryApproval) {
    return this.approve(TEST_CASES, testCaseId.parse(id), version, options);
  }

  listRequirements(ref = 'HEAD'): RegistryEntry<'requirement'>[] {
    const commit = this.#git.resolveCommit(ref);
    const files = this.#inventory.files(commit, REQUIREMENTS);
    this.#inventory.readCounter(commit, files);
    return [...files].map(([id, versions]) => this.requirementEntry(commit, id, versions.length));
  }

  listTestCases(ref = 'HEAD'): RegistryEntry<'testCase'>[] {
    const commit = this.#git.resolveCommit(ref);
    return [...this.#inventory.files(commit, TEST_CASES)].map(([id, versions]) =>
      this.testCaseEntry(commit, id, versions.length),
    );
  }

  verifyRequirement(id: string, version?: number, ref = 'HEAD'): RegistryEntry<'requirement'> {
    const commit = this.#git.resolveCommit(ref);
    const files = this.#inventory.files(commit, REQUIREMENTS);
    this.#inventory.readCounter(commit, files);
    return this.requirementEntry(commit, reqId.parse(id), version ?? latestVersion(files, id));
  }

  verifyTestCase(id: string, version?: number, ref = 'HEAD'): RegistryEntry<'testCase'> {
    const commit = this.#git.resolveCommit(ref);
    return this.testCaseEntry(
      commit,
      testCaseId.parse(id),
      version ?? latestVersion(this.#inventory.files(commit, TEST_CASES), id),
    );
  }

  private requirementEntry(commit: string, id: string, version: number): RegistryEntry<'requirement'> {
    const requirement = this.readDocument(commit, REQUIREMENTS, id, version);
    return { requirement, ...this.approvalState(commit, REQUIREMENTS, requirement) };
  }

  private testCaseEntry(commit: string, id: string, version: number): RegistryEntry<'testCase'> {
    const testCase = this.readDocument(commit, TEST_CASES, id, version);
    return { testCase, ...this.approvalState(commit, TEST_CASES, testCase) };
  }

  private approvalState(commit: string, root: typeof REQUIREMENTS | typeof TEST_CASES, object: Document) {
    const digest = registryDigest(object);
    try {
      this.verifyApproval(commit, root, object);
      return { digest, approved: true };
    } catch (cause) {
      if (cause instanceof RegistryError && cause.code === 'GIT_UNAVAILABLE') throw cause;
      const error = approvalError(object, cause);
      return { digest, approved: false, code: error.code, reason: error.message };
    }
  }

  private approve(
    root: typeof REQUIREMENTS | typeof TEST_CASES,
    id: string,
    version: number,
    options: RegistryApproval,
  ) {
    return this.#git.withWriteLock(() => {
      const commit = this.#git.resolveCommit('HEAD');
      const object = this.readDocument(commit, root, id, version);
      const tag = versionTag(object);
      try {
        const draft = this.requireDraftHistory(commit, root, object);
        verifyRegistryApproval(object, options.records, this.#trust);
        if (object.schema === 'jig.test-case/v1') this.requireCaseBinding(object, draft, commit);

        const digests = options.records.map(digestOf);
        if (this.#git.hasTag(tag)) {
          const approval = this.verifyApproval(commit, root, object);
          if (approval.records.join(',') !== digests.join(','))
            throw new Error(`The immutable tag ${tag} already names different approval records`);
          return approval;
        }

        const updates = new Map<string, Uint8Array>();
        for (const [index, digest] of digests.entries()) {
          const file = recordPath(digest);
          const existing = this.#git.read(commit, file);
          if (existing && digestOf(existing) !== digest) throw new Error(`Corrupt registry record ${file}`);
          if (!existing) updates.set(file, options.records[index]);
        }
        const target = this.#git.commit(`Approve ${tag}`, updates, options.gitSigningKey);
        this.#git.requireSignedCommit(target);
        this.#git.writeTag(
          tag,
          target,
          canonicalJson({ digest: registryDigest(object), records: digests }),
          options.gitSigningKey,
        );
        return this.verifyApproval(target, root, object);
      } catch (cause) {
        if (cause instanceof RegistryError && cause.code === 'GIT_UNAVAILABLE') throw cause;
        throw approvalError(object, cause);
      }
    });
  }

  private verifyApproval(commit: string, root: typeof REQUIREMENTS | typeof TEST_CASES, object: Document) {
    const tag = versionTag(object);
    const { target, metadata } = this.#git.signedTag(tag, commit);
    const approval = parseTagMetadata(metadata);
    const taggedObject = this.readDocument(target, root, object.id, object.version);
    const draft = this.requireDraftHistory(target, root, taggedObject);
    if (approval.digest !== registryDigest(taggedObject) || approval.digest !== registryDigest(object))
      throw new Error('Approved object digest differs from the signed tag');
    const records = approval.records.map(digest => {
      const file = recordPath(digest);
      const record = this.#git.read(target, file);
      const current = this.#git.read(commit, file);
      if (!record || digestOf(record) !== digest || !current?.equals(record))
        throw new Error(`Missing or altered record ${file}`);
      return record;
    });
    verifyRegistryApproval(object, records, this.#trust);
    if (object.schema === 'jig.test-case/v1') this.requireCaseBinding(object, draft, target, commit);
    return { ...approval, tag, commit: target };
  }

  private readDocument<K extends typeof REQUIREMENTS | typeof TEST_CASES>(
    commit: string,
    root: K,
    id: string,
    version: number,
  ): K extends typeof REQUIREMENTS ? Requirement : TestCase {
    try {
      const value = this.#inventory.readVersion(commit, root, id, version);
      const object = root === REQUIREMENTS ? parseRequirement(value) : parseCase(value);
      requireMatchesPath(object, id, version);
      return object as K extends typeof REQUIREMENTS ? Requirement : TestCase;
    } catch (cause) {
      if (cause instanceof RegistryError && cause.code === 'GIT_UNAVAILABLE') throw cause;
      const code = root === REQUIREMENTS ? 'UNAPPROVED_REQUIREMENT' : 'UNAPPROVED_TEST_CASE';
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new RegistryError(code, `${id}@v${version}: ${detail}`, { cause });
    }
  }

  private requireDraftHistory(commit: string, root: typeof REQUIREMENTS | typeof TEST_CASES, object: Document) {
    const { id, version } = object;
    const history = this.#git.fileHistory(commit, versionedPath(root, id, version));
    if (history.origins.length !== 1)
      throw new Error(`Version ${versionTag(object)} needs exactly one creation commit`);
    this.#git.requireSignedCommit(history.origins[0]);
    const digest = registryDigest(object);
    for (const change of history.changes) {
      if (registryDigest(this.readDocument(change, root, id, version)) !== digest)
        throw new Error(`Version ${versionTag(object)} was modified after creation; create a new version`);
    }
    return history.origins[0];
  }

  private makeTestCase(commit: string, id: string, version: number, input: TestCaseInput): TestCase {
    const test = this.#git.read(commit, input.file);
    if (!test) throw new RegistryError('INVALID_REGISTRY', `Test source must be committed: ${input.file}`);
    const object = parseCase({ ...input, schema: 'jig.test-case/v1', id, version, testDigest: digestOf(test) });
    this.requireCaseBinding(object, commit);
    return object;
  }

  private requireCaseBinding(testCase: TestCase, ...commits: string[]) {
    // Item IDs can survive a rewrite. Compare the requirement at draft, approval and review.
    const requirementId = requirementForCase(testCase.id);
    const digests = new Set<string>();
    for (const commit of new Set(commits)) {
      const test = this.#git.read(commit, testCase.file);
      if (!test || digestOf(test) !== testCase.testDigest)
        throw new Error(`Test source differs from ${testCase.id} testDigest`);
      const version = latestVersion(this.#inventory.files(commit, REQUIREMENTS), requirementId);
      const requirement = this.readDocument(commit, REQUIREMENTS, requirementId, version);
      if (testCase.verifies.some(id => !requirement.items.some(item => item.id === id)))
        throw new Error(`Test case ${testCase.id} refers to an unknown item of ${requirementId}`);
      digests.add(registryDigest(requirement));
    }
    if (digests.size !== 1) throw new Error(`${requirementId} changed since the draft. Revise ${testCase.id}.`);
  }

  private writeDraft(object: Document, options: RegistryWrite, updates = new Map<string, Uint8Array>()) {
    const root = object.schema === 'jig.requirement/v1' ? REQUIREMENTS : TEST_CASES;
    const file = versionedPath(root, object.id, object.version);
    if (this.#git.read(this.#git.resolveCommit('HEAD'), file))
      throw new RegistryError('INVALID_REGISTRY', `Registry version already exists: ${versionTag(object)}`);
    updates.set(file, jsonBytes(object));
    this.#git.commit(`Draft ${versionTag(object)}`, updates, options.gitSigningKey);
  }
}

function parseTagMetadata(value: unknown): { digest: string; records: string[] } {
  if (
    !value ||
    typeof value !== 'object' ||
    !('digest' in value) ||
    typeof value.digest !== 'string' ||
    !('records' in value) ||
    !Array.isArray(value.records) ||
    value.records.some(record => typeof record !== 'string') ||
    Object.keys(value).length !== 2
  )
    throw new Error('Invalid registry tag metadata');
  return { digest: value.digest, records: value.records };
}

function requirementId(nextId: number) {
  return `REQ-${String(nextId).padStart(4, '0')}`;
}

function versionTag({ id, version }: Document) {
  return `${id}@v${version}`;
}

function jsonBytes(data: unknown) {
  return encoder.encode(`${canonicalJson(data)}\n`);
}
