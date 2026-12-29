import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fc from 'fast-check';
import {
  canonicalDigest,
  canonicalJson,
  itemVerdictSchema,
  jigSchemas,
  keyIdOf,
  lockfileSchema,
  mapCheckOutcomeToInk,
  modeSchema,
  omissionSchema,
  processDefinitionSchema,
  profileSchema,
  readinessSchema,
  requirementApprovalDigest,
  requirementCounterSchema,
  requirementSchema,
  testCaseSchema,
  toInkSidecar,
} from '../src/index.ts';

const HASH_A = `sha256:${'a'.repeat(64)}` as const;
const HASH_B = `sha256:${'b'.repeat(64)}` as const;
const KEY_QA = 'ed25519:3f1c001122334455' as const;
const KEY_HARNESS = 'ed25519:9ab2001122334455' as const;
const KEY_ANCHOR = 'ed25519:77d0001122334455' as const;

const validRequirement = {
  schema: 'jig.requirement/v1' as const,
  id: 'REQ-0142',
  version: 1,
  title: 'Reason for change on edits to approved records',
  items: [
    { id: 'REQ-0142.1', statement: 'Editing a field of an approved record requires a non-empty reason.' },
    { id: 'REQ-0142.2', statement: 'The audit trail stores user, UTC timestamp, field, old value, new value, reason.' },
  ],
  tier: 3 as const,
  tierRationale: 'Touches electronic records and their audit trail.',
  links: { process: 'QC record maintenance', risk: 'RISK-017', clauses: ['A11 §9', '11.10(e)'] },
  mode: 'controlled' as const,
  externalRefs: [{ system: 'jira', key: 'QC-311' }],
};

// @req JIG-FR-01
test('all 10 Jig schemas validate canonical examples and fail closed on unknown keys', () => {
  assert.equal(Object.keys(jigSchemas).length, 10);

  assert.ok(requirementCounterSchema.safeParse({ schema: 'jig.requirement-counter/v1', nextId: 143 }).success);
  assert.equal(
    requirementCounterSchema.safeParse({ schema: 'jig.requirement-counter/v1', nextId: 143, extra: true }).success,
    false,
  );

  assert.ok(requirementSchema.safeParse(validRequirement).success);
  assert.equal(requirementSchema.safeParse({ ...validRequirement, unexpected: 1 }).success, false);
  assert.equal(requirementSchema.safeParse({ ...validRequirement, id: 'REQ-12' }).success, false);

  const tc = {
    schema: 'jig.test-case/v1',
    id: 'TC-0142-01',
    version: 1,
    verifies: ['REQ-0142.1'],
    kind: 'scripted',
    file: 'acceptance/test_reason.ts',
    testDigest: HASH_A,
    preconditions: ['record approved'],
    expected: 'save refused without reason',
  };
  assert.ok(testCaseSchema.safeParse(tc).success);
  assert.equal(testCaseSchema.safeParse({ ...tc, extra: 'x' }).success, false);

  const proc = {
    schema: 'jig.process/v1',
    id: 'default',
    version: 1,
    invariants: [
      'tests-before-code',
      'red-green-proven',
      'fail-closed',
      'humans-sign',
      'agents-cannot-approve',
      'tier-floor',
      'revision-binding',
      'delivered-equals-verified',
      'no-silent-omission',
    ],
    stages: ['S0', 'S1', 'S1b', 'S3', 'S3a', 'S3b', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'],
    extraSteps: [],
    tiers: {
      '1': { mutationFloor: null, signatures: 1, itemVerdict: 'summary', approvalDepth: 'attributable-status' },
      '2': { mutationFloor: 0.7, signatures: 2, passAfterRetry: 'flag', itemVerdict: 'per-item' },
      '3': {
        mutationFloor: 0.85,
        signatures: 2,
        securityReview: true,
        passAfterRetry: 'block',
        itemVerdict: 'per-item',
      },
    },
    proposals: { 'requirement-draft': 'on', tier: 'on', impact: 'on', dwellTimeSeconds: { '2': 120, '3': 300 } },
    preApprovedNotApplicable: [],
    changeClasses: ['standard', 'defect'],
    wipLimit: 3,
    interruptedRuns: 'abandon-and-restart',
    auditorDryRun: 'required-before-first-audit',
    repairLoopLimit: 3,
  };
  assert.ok(processDefinitionSchema.safeParse(proc).success);
  assert.equal(processDefinitionSchema.safeParse({ ...proc, extra: 1 }).success, false);

  const lock = {
    schema: 'jig.lock/v1',
    id: 'cfg-1',
    agents: {
      'test-author': { adapter: 'claude-code', runtime: 'claude@1.0', model: 'm1', promptSha256: HASH_A },
      implementer: { adapter: 'claude-code', runtime: 'claude@1.0', model: 'm1', promptSha256: HASH_A },
      reviewer: { adapter: 'claude-code', runtime: 'claude@1.0', model: 'm2', promptSha256: HASH_B },
    },
    agentRuntime: {
      managedSettingsSha256: HASH_A,
      hooks: [{ event: 'PreToolUse', commandSha256: HASH_A, onFailure: 'block' }],
      sandboxProfileSha256: HASH_A,
      egressAllowlistSha256: HASH_A,
      gateway: 'pin-gateway@0.1.0',
      image: HASH_A,
    },
    verification: {
      harness: 'jig@0.1.0',
      verifierSandbox: { provider: 'sysbox', image: HASH_A, profileSha256: HASH_A },
      frameworks: { stryker: '10.1.1' },
      mutation: 'stryker@10.1.1',
      retries: 'recorded',
    },
    policy: { engine: 'jig-policy@0.1.0', processDefinitionSha256: HASH_A, signedBy: KEY_QA },
    evidence: {
      schema: 'ink/v0.1',
      signer: KEY_HARNESS,
      anchors: KEY_ANCHOR,
      store: 'worm-dir',
      retentionYears: 10,
    },
  };
  assert.ok(lockfileSchema.safeParse(lock).success);
  // Old non-Ink key ID format must be rejected.
  assert.equal(
    lockfileSchema.safeParse({ ...lock, policy: { ...lock.policy, signedBy: 'qa-key:3f1c' } }).success,
    false,
  );

  assert.ok(
    profileSchema.safeParse({
      schema: 'jig.profile/v1',
      language: 'ts',
      buildCmd: 'npm run build',
      unitCmd: 'npm test',
      acceptanceCmd: 'npm run test:acceptance',
    }).success,
  );
  assert.ok(modeSchema.safeParse({ schema: 'jig.mode/v1', components: { core: 'controlled' } }).success);
  assert.ok(
    readinessSchema.safeParse({
      schema: 'jig.readiness/v1',
      date: '2026-12-09',
      recordedAt: '2026-12-09T10:00:00Z',
      offline: true,
      checks: [{ id: 'R-01', title: 'AGENTS.md', status: 'pass', detail: 'present' }],
    }).success,
  );
});

// @req JIG-INV-16
test('omissions and item verdicts require non-empty rationales, limits and Ink key IDs', () => {
  const omission = {
    schema: 'jig.omission/v1',
    id: 'OM-001',
    changeId: 'CHG-1',
    check: 'mutation',
    kind: 'pre-approved-not-applicable',
    rationale: 'Configuration-only change; no executable code modified.',
    signedBy: KEY_QA,
    signedAt: '2026-12-09T10:00:00Z',
  };
  assert.ok(omissionSchema.safeParse(omission).success);
  assert.equal(omissionSchema.safeParse({ ...omission, rationale: '' }).success, false);

  const verdict = {
    schema: 'jig.item-verdict/v1',
    changeId: 'CHG-1',
    requirementId: 'REQ-0142',
    requirementVersion: 1,
    items: [{ itemId: 'REQ-0142.1', outcome: 'pass', testCases: ['TC-0142-01'], receiptDigests: [HASH_A] }],
    limits: ['Tests ran on synthetic fixture data; PQ remains the quality unit decision.'],
  };
  assert.ok(itemVerdictSchema.safeParse(verdict).success);
  assert.equal(itemVerdictSchema.safeParse({ ...verdict, limits: [] }).success, false);
});

// @req JIG-INV-02 JIG-INV-16
test('mapCheckOutcomeToInk never turns not-applicable or unrun checks into pass', () => {
  assert.deepEqual(mapCheckOutcomeToInk('not-applicable'), {
    inkOutcome: 'not-run',
    requiresSignedOmission: true,
  });
  assert.deepEqual(mapCheckOutcomeToInk('not-run'), {
    inkOutcome: 'not-run',
    requiresSignedOmission: true,
  });
  assert.deepEqual(mapCheckOutcomeToInk('unavailable'), {
    inkOutcome: 'unavailable',
    requiresSignedOmission: false,
  });
  assert.deepEqual(mapCheckOutcomeToInk('pass'), {
    inkOutcome: 'pass',
    requiresSignedOmission: false,
  });
});

// @req JIG-FR-02
test('requirementApprovalDigest strips externalRefs, keyIdOf matches Ink format, and toInkSidecar is deterministic', () => {
  const d1 = requirementApprovalDigest(validRequirement);
  const d2 = requirementApprovalDigest({
    ...validRequirement,
    externalRefs: [{ system: 'jira', key: 'QC-999' }],
  });
  const d3 = requirementApprovalDigest({ ...validRequirement, title: 'Changed title' });
  assert.equal(d1, d2);
  assert.notEqual(d1, d3);

  const { publicKey } = generateKeyPairSync('ed25519');
  assert.match(keyIdOf(publicKey), /^ed25519:[0-9a-f]{16}$/);

  const sidecar = toInkSidecar({ b: 2, a: 1 });
  assert.equal(sidecar.digest, canonicalDigest({ a: 1, b: 2 }));
  assert.equal(sidecar.contentPath, `content/sha256-${sidecar.digest.slice(7)}`);
  assert.equal(new TextDecoder().decode(sidecar.bytes), '{"a":1,"b":2}');
});

// @req JIG-FR-02
test('property: canonicalJson is stable under key reordering', () => {
  fc.assert(
    fc.property(
      fc.dictionary(fc.string(), fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null))),
      obj => {
        const reversed = Object.fromEntries(Object.entries(obj).reverse());
        assert.equal(canonicalJson(obj), canonicalJson(reversed));
        assert.equal(canonicalDigest(obj), canonicalDigest(reversed));
      },
    ),
  );
});
