import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { GitRegistry, type RequirementInput, type TestCaseInput } from '../src/index.ts';
import { requirementRecords, syntheticRegistrySigner, testCaseApproval } from './fixtures.ts';

const requirementInput: RequirementInput = {
  title: 'Release authorization',
  items: ['The release endpoint rejects a request without an approval.'],
  tier: 2,
  tierRationale: 'The result determines whether a release is authorized.',
  links: { clauses: ['demo'] },
  mode: 'controlled',
};
const testFile = 'acceptance/release.test.ts';
const testSource = '// @verifies REQ-0001.1\ntest("rejects unapproved releases", async () => {})\n';

// @req JIG-FR-03 JIG-INV-04 JIG-INV-13
test('approves exact versions and verifies a requirement and case from an offline bare clone', t => {
  const { registry, git, repo, root, allowedSignersFile, gitSigningKey, qa, owner, trust } = fixture(t);
  const requirement = registry.createRequirement(requirementInput, { gitSigningKey, counterSigner: qa });
  assert.equal(requirement.id, 'REQ-0001');
  assert.equal(registry.verifyRequirement(requirement.id).approved, false);
  const records = requirementRecords(requirement, owner, qa);
  registry.approveRequirement(requirement.id, 1, { gitSigningKey, records });
  registry.approveRequirement(requirement.id, 1, { gitSigningKey, records });

  const testCase = registry.createTestCase(requirement.id, caseInput(requirement.items[0].id), { gitSigningKey });
  assert.equal(testCase.id, 'TC-0001-01');
  assert.equal(registry.listTestCases()[0].approved, false);
  registry.approveTestCase(testCase.id, 1, { gitSigningKey, records: [testCaseApproval(testCase, qa)] });

  const bare = join(root, 'registry.git');
  git('clone', '--bare', '--local', repo, bare);
  const offline = new GitRegistry({ repository: bare, allowedSignersFile, trust });
  assert.equal(offline.verifyRequirement('REQ-0001').approved, true);
  assert.equal(offline.verifyTestCase('TC-0001-01').approved, true);

  const revised = registry.reviseRequirement(
    requirement.id,
    { ...requirementInput, title: 'Change to release approval' },
    { gitSigningKey },
  );
  assert.equal(revised.version, 2);
  assert.equal(registry.listRequirements()[0].approved, false);
  assert.equal(registry.verifyRequirement(requirement.id, 1).approved, true);
  assert.equal(registry.createRequirement(requirementInput, { gitSigningKey, counterSigner: qa }).id, 'REQ-0002');
});

// @req JIG-FR-03 JIG-INV-04 JIG-FR-08
test('a case approval applies only to its original requirement revision', t => {
  const { registry, git, repo, gitSigningKey, qa, owner } = fixture(t);
  const requirement = registry.createRequirement(requirementInput, { gitSigningKey, counterSigner: qa });
  registry.approveRequirement(requirement.id, 1, {
    gitSigningKey,
    records: requirementRecords(requirement, owner, qa),
  });
  const input = caseInput(requirement.items[0].id);
  const approved = registry.createTestCase(requirement.id, input, { gitSigningKey });
  const pending = registry.createTestCase(requirement.id, input, { gitSigningKey });
  registry.approveTestCase(approved.id, 1, { gitSigningKey, records: [testCaseApproval(approved, qa)] });
  writeFileSync(
    join(repo, '.jig/requirements/REQ-0001/v1.json'),
    JSON.stringify({ ...requirement, externalRefs: [{ system: 'jira', key: 'PROD-42' }] }),
  );
  git('commit', '-am', 'Attach informational link');
  assert.equal(registry.verifyTestCase(approved.id).approved, true);
  const previous = git('rev-parse', 'HEAD');
  const revised = registry.reviseRequirement(
    requirement.id,
    { ...requirementInput, items: ['The release endpoint rejects a request without two approvals.'] },
    { gitSigningKey },
  );
  registry.approveRequirement(revised.id, 2, { gitSigningKey, records: requirementRecords(revised, owner, qa) });
  assert.equal(revised.items[0].id, requirement.items[0].id);
  assert.equal(registry.verifyTestCase(approved.id).approved, false);
  assert.equal(registry.verifyTestCase(approved.id, 1, previous).approved, true);
  const head = git('rev-parse', 'HEAD');
  assert.throws(
    () => registry.approveTestCase(pending.id, 1, { gitSigningKey, records: [testCaseApproval(pending, qa)] }),
    { code: 'UNAPPROVED_TEST_CASE' },
  );
  assert.equal(git('rev-parse', 'HEAD'), head);
  const next = registry.reviseTestCase(
    approved.id,
    { ...input, expected: revised.items[0].statement },
    { gitSigningKey },
  );
  registry.approveTestCase(next.id, 2, { gitSigningKey, records: [testCaseApproval(next, qa)] });
  assert.equal(registry.verifyTestCase(next.id).approved, true);
});

// @req JIG-FR-03 JIG-INV-04 JIG-INV-08 JIG-INV-09 JIG-INV-13
test('rejects altered requirements, unsigned tags, and records in the wrong signing role', t => {
  const { registry, git, repo, gitSigningKey, qa, owner } = fixture(t);
  const requirement = registry.createRequirement(requirementInput, { gitSigningKey, counterSigner: qa });
  const records = requirementRecords(requirement, owner, qa);
  const swapped = requirementRecords(requirement, qa, owner);
  assert.throws(() => registry.approveRequirement(requirement.id, 1, { gitSigningKey, records: swapped }), {
    code: 'UNAPPROVED_REQUIREMENT',
  });
  assert.throws(
    () =>
      registry.approveRequirement(requirement.id, 1, { gitSigningKey, records: [records[0], records[2], records[1]] }),
    { code: 'UNAPPROVED_REQUIREMENT' },
  );
  registry.approveRequirement(requirement.id, 1, { gitSigningKey, records });

  const path = `.jig/requirements/${requirement.id}/v1.json`;
  writeFileSync(
    join(repo, path),
    JSON.stringify({ ...requirement, externalRefs: [{ system: 'jira', key: 'PROD-42' }] }),
  );
  git('commit', '-am', 'Update informational link');
  assert.equal(registry.verifyRequirement(requirement.id).approved, true);
  writeFileSync(join(repo, path), JSON.stringify({ ...requirement, title: 'Altered requirement' }));
  git('commit', '-am', 'Alter approved requirement');
  assert.equal(registry.verifyRequirement(requirement.id).approved, false);
  assert.equal(registry.verifyRequirement(requirement.id).code, 'UNAPPROVED_REQUIREMENT');

  git('reset', '--hard', `${requirement.id}@v1`);
  git('tag', '--force', '--annotate', `${requirement.id}@v1`, '-m', 'Unsigned replacement');
  assert.equal(registry.verifyRequirement(requirement.id).approved, false);
});

// @req JIG-FR-03 JIG-INV-04
test('rejects counter rollback, non-atomic items, and changed test bytes', t => {
  const { registry, git, repo, gitSigningKey, qa, owner } = fixture(t);
  const allocation = { gitSigningKey, counterSigner: qa };
  assert.throws(
    () =>
      registry.createRequirement(
        { ...requirementInput, items: ['The endpoint must accept and must sign.'] },
        allocation,
      ),
    { code: 'INVALID_REGISTRY' },
  );
  const requirement = registry.createRequirement(requirementInput, allocation);
  const records = requirementRecords(requirement, owner, qa);
  registry.approveRequirement(requirement.id, 1, { gitSigningKey, records });

  const testCase = registry.createTestCase(requirement.id, caseInput(requirement.items[0].id), { gitSigningKey });
  const caseApproval = testCaseApproval(testCase, qa);
  registry.approveTestCase(testCase.id, 1, { gitSigningKey, records: [caseApproval] });
  writeFileSync(join(repo, testFile), testSource + '\n');
  git('commit', '-am', 'Change approved test bytes');
  assert.equal(registry.verifyTestCase(testCase.id).approved, false);
  assert.equal(registry.verifyTestCase(testCase.id).code, 'UNAPPROVED_TEST_CASE');

  const path = '.jig/requirements/counter.json';
  const counter = JSON.parse(readFileSync(join(repo, path), 'utf8'));
  writeFileSync(join(repo, path), JSON.stringify({ ...counter, nextId: 1 }));
  git('commit', '-am', 'Roll back counter');
  assert.throws(() => registry.createRequirement(requirementInput, allocation), /counter/);
});

function caseInput(item: string): TestCaseInput {
  return {
    verifies: [item],
    kind: 'scripted',
    file: testFile,
    preconditions: [],
    expected: 'A request without approval is rejected.',
  };
}

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'jig-registry-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const repo = join(root, 'product');
  mkdirSync(repo);
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    }).trim();
  const gitSigningKey = join(root, 'git_ed25519');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'jig-registry-fixture', '-f', gitSigningKey]);
  const allowedSignersFile = join(root, 'allowed_signers');
  writeFileSync(allowedSignersFile, `registry@example.invalid ${readFileSync(`${gitSigningKey}.pub`, 'utf8')}`);
  const qa = syntheticRegistrySigner('qa');
  const owner = syntheticRegistrySigner('owner');
  const trust = {
    qaKeys: new Map([[qa.keyId, qa.publicKey]]),
    requirementOwnerKeys: new Map([[owner.keyId, owner.publicKey]]),
  };
  git('init', '-b', 'main');
  git('config', 'user.name', 'Jig Registry Fixture');
  git('config', 'user.email', 'registry@example.invalid');
  mkdirSync(join(repo, 'acceptance'));
  writeFileSync(join(repo, testFile), testSource);
  git('add', '--', testFile);
  git('commit', '-m', 'Fixture baseline');
  const registry = new GitRegistry({ repository: repo, allowedSignersFile, trust });
  return { registry, git, repo, root, allowedSignersFile, gitSigningKey, qa, owner, trust };
}
