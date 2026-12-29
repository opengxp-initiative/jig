import { z } from 'zod';
import {
  changeClass,
  checkOutcome,
  compiledInvariants,
  compiledStages,
  digest,
  fourStateOutcome,
  isoDate,
  isoDateTime,
  keyId,
  nonEmpty,
  reqId,
  reqItemId,
  riskTier,
  testCaseId,
} from './common.ts';

/** .jig/requirements/counter.json */
export const requirementCounterSchema = z.strictObject({
  schema: z.literal('jig.requirement-counter/v1'),
  nextId: z.number().int().positive(),
});

/** .jig/requirements/REQ-NNNN/v<k>.json (plan Appendix B) */
export const requirementSchema = z.strictObject({
  schema: z.literal('jig.requirement/v1'),
  id: reqId,
  version: z.number().int().positive(),
  title: nonEmpty,
  items: z
    .array(
      z.strictObject({
        id: reqItemId,
        statement: nonEmpty,
      }),
    )
    .min(1),
  tier: riskTier,
  tierRationale: nonEmpty,
  links: z.strictObject({
    process: nonEmpty.optional(),
    risk: nonEmpty.optional(),
    clauses: z.array(nonEmpty).min(1),
  }),
  mode: z.enum(['exploratory', 'controlled']),
  externalRefs: z
    .array(
      z.strictObject({
        system: nonEmpty,
        key: nonEmpty,
      }),
    )
    .optional(),
});

/** .jig/test-cases/TC-<req>-<nn>/v<k>.json (plan Appendix B) */
export const testCaseSchema = z.strictObject({
  schema: z.literal('jig.test-case/v1'),
  id: testCaseId,
  version: z.number().int().positive(),
  verifies: z.array(reqItemId).min(1),
  kind: z.enum(['scripted', 'property', 'e2e', 'negative']),
  file: nonEmpty,
  testDigest: digest,
  preconditions: z.array(nonEmpty),
  expected: nonEmpty,
});

const tierRuleSchema = z.strictObject({
  mutationFloor: z.number().min(0).max(1).nullable(),
  mutationFloorStatus: z.enum(['provisional', 'calibrated']).optional(),
  signatures: z.number().int().min(1),
  securityReview: z.boolean().optional(),
  passAfterRetry: z.enum(['allow', 'flag', 'block']).optional(),
  itemVerdict: z.enum(['summary', 'per-item']),
  approvalDepth: z.enum(['attributable-status', 'full-ceremony']).optional(),
  openQuestions: z.enum(['proposed-only', 'blocked']).optional(),
});

/** .jig/process.json (signed as .jig/process.json.dsse; plan Appendix B) */
export const processDefinitionSchema = z.strictObject({
  schema: z.literal('jig.process/v1'),
  id: nonEmpty,
  version: z.number().int().positive(),
  invariants: z.array(z.enum(compiledInvariants)).min(compiledInvariants.length),
  stages: z.array(z.enum(compiledStages)).min(compiledStages.length),
  extraSteps: z.array(
    z.strictObject({
      after: z.enum(compiledStages),
      id: nonEmpty,
      tiers: z.array(riskTier).min(1),
      signers: z.number().int().min(1),
      role: nonEmpty,
    }),
  ),
  tiers: z.strictObject({
    '1': tierRuleSchema,
    '2': tierRuleSchema,
    '3': tierRuleSchema,
  }),
  proposals: z.strictObject({
    'requirement-draft': z.enum(['on', 'off']),
    tier: z.enum(['on', 'off']),
    impact: z.enum(['on', 'off']),
    dwellTimeSeconds: z.strictObject({
      '2': z.number().int().min(0),
      '3': z.number().int().min(0),
    }),
  }),
  preApprovedNotApplicable: z.array(
    z.strictObject({
      check: nonEmpty,
      tiers: z.array(riskTier).min(1),
      when: nonEmpty,
      rationale: nonEmpty,
    }),
  ),
  changeClasses: z.array(changeClass).min(1),
  jiraTrigger: z
    .strictObject({
      status: nonEmpty,
      roles: z.array(nonEmpty).min(1),
    })
    .optional(),
  wipLimit: z.number().int().positive(),
  interruptedRuns: z.literal('abandon-and-restart'),
  auditorDryRun: z.enum(['required-before-first-audit', 'completed']),
  repairLoopLimit: z.number().int().min(1),
});

const agentEntrySchema = z.strictObject({
  adapter: nonEmpty,
  runtime: nonEmpty,
  model: nonEmpty,
  promptSha256: digest,
  schema: nonEmpty.optional(),
});

/** .jig/jig.lock.json (plan Appendix B & E.1: Ink ed25519:<16 hex> key IDs) */
export const lockfileSchema = z.strictObject({
  schema: z.literal('jig.lock/v1'),
  id: nonEmpty,
  agents: z.strictObject({
    'test-author': agentEntrySchema,
    implementer: agentEntrySchema,
    reviewer: agentEntrySchema,
  }),
  agentRuntime: z.strictObject({
    managedSettingsSha256: digest,
    hooks: z.array(
      z.strictObject({
        event: nonEmpty,
        commandSha256: digest,
        onFailure: z.enum(['block', 'record']),
      }),
    ),
    sandboxProfileSha256: digest,
    egressAllowlistSha256: digest,
    gateway: nonEmpty,
    image: digest,
  }),
  verification: z.strictObject({
    harness: nonEmpty,
    verifierSandbox: z.strictObject({
      provider: nonEmpty,
      image: digest,
      profileSha256: digest,
    }),
    frameworks: z.record(nonEmpty, nonEmpty),
    mutation: nonEmpty,
    retries: z.literal('recorded'),
  }),
  policy: z.strictObject({
    engine: nonEmpty,
    processDefinitionSha256: digest,
    signedBy: keyId,
  }),
  evidence: z.strictObject({
    schema: z.literal('ink/v0.1'),
    signer: keyId,
    anchors: keyId,
    witness: nonEmpty.optional(),
    tsa: z.string().url().optional(),
    store: nonEmpty,
    retentionYears: z.number().int().positive(),
  }),
});

/** .jig/profile.json */
export const profileSchema = z.strictObject({
  schema: z.literal('jig.profile/v1'),
  language: z.enum(['ts', 'python']),
  buildCmd: nonEmpty,
  unitCmd: nonEmpty,
  acceptanceCmd: nonEmpty,
  mutationCmd: nonEmpty.optional(),
  contract: z
    .strictObject({
      coldStartCmd: nonEmpty,
      buildIdCmd: nonEmpty,
    })
    .optional(),
});

/** .jig/mode.json */
export const modeSchema = z.strictObject({
  schema: z.literal('jig.mode/v1'),
  components: z.record(nonEmpty, z.enum(['exploratory', 'controlled'])),
});

/** .jig/readiness/YYYY-MM-DD.json */
export const readinessSchema = z.strictObject({
  schema: z.literal('jig.readiness/v1'),
  date: isoDate,
  recordedAt: isoDateTime,
  offline: z.boolean(),
  checks: z
    .array(
      z.strictObject({
        id: z.string().regex(/^R-(0[1-9]|1[0-4])$/, 'must be R-01..R-14'),
        title: nonEmpty,
        status: fourStateOutcome,
        detail: nonEmpty,
      }),
    )
    .min(1),
});

/** Signed omission record (plan §3.4e, JIG-INV-16) */
export const omissionSchema = z.strictObject({
  schema: z.literal('jig.omission/v1'),
  id: nonEmpty,
  changeId: nonEmpty,
  check: nonEmpty,
  kind: z.enum(['pre-approved-not-applicable', 'deferred', 'environment-limit']),
  rationale: nonEmpty,
  signedBy: keyId,
  signedAt: isoDateTime,
  preApprovedRuleRef: nonEmpty.optional(),
});

/** Per-acceptance-item verdict with mandatory limits block (plan §3.4e, IH-01) */
export const itemVerdictSchema = z.strictObject({
  schema: z.literal('jig.item-verdict/v1'),
  changeId: nonEmpty,
  requirementId: reqId,
  requirementVersion: z.number().int().positive(),
  items: z
    .array(
      z.strictObject({
        itemId: reqItemId,
        outcome: checkOutcome,
        testCases: z.array(testCaseId),
        receiptDigests: z.array(digest),
        omissionId: nonEmpty.optional(),
      }),
    )
    .min(1),
  limits: z.array(nonEmpty).min(1),
});

export const jigSchemas = {
  'requirement-counter': requirementCounterSchema,
  requirement: requirementSchema,
  'test-case': testCaseSchema,
  process: processDefinitionSchema,
  lockfile: lockfileSchema,
  profile: profileSchema,
  mode: modeSchema,
  readiness: readinessSchema,
  omission: omissionSchema,
  'item-verdict': itemVerdictSchema,
} as const;

export type Requirement = z.infer<typeof requirementSchema>;
export type RequirementCounter = z.infer<typeof requirementCounterSchema>;
export type TestCase = z.infer<typeof testCaseSchema>;
export type ProcessDefinition = z.infer<typeof processDefinitionSchema>;
export type Lockfile = z.infer<typeof lockfileSchema>;
export type Profile = z.infer<typeof profileSchema>;
export type ModeConfig = z.infer<typeof modeSchema>;
export type ReadinessReport = z.infer<typeof readinessSchema>;
export type OmissionRecord = z.infer<typeof omissionSchema>;
export type ItemVerdict = z.infer<typeof itemVerdictSchema>;
