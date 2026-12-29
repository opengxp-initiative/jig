import { z } from 'zod';

export const SPEC_VERSION = 'v0.1';
export const NAMESPACE = 'https://opengxp.net/schemas/jig';

export const schemaId = (name: string) => `${NAMESPACE}/${SPEC_VERSION}/${name}.json`;

export const nonEmpty = z.string().min(1);
export const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/, 'must be sha256:<64 lowercase hex>');
/** Ink spec §9.1 key identifier format. */
export const keyId = z.string().regex(/^ed25519:[0-9a-f]{16}$/, 'must be ed25519:<16 lowercase hex>');
export const reqId = z.string().regex(/^REQ-\d{4,}$/, 'must be REQ-<4+ digits>');
export const reqItemId = z.string().regex(/^REQ-\d{4,}\.\d+$/, 'must be REQ-<4+ digits>.<item>');
export const testCaseId = z.string().regex(/^TC-\d{4,}-\d{2,}$/, 'must be TC-<req>-<2+ digits>');
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
export const isoDateTime = z.string().datetime({ offset: true });
export const riskTier = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);

export const fourStateOutcome = z.enum(['pass', 'fail', 'not-run', 'unavailable']);
export const checkOutcome = z.enum(['pass', 'fail', 'not-run', 'unavailable', 'not-applicable']);
export const changeClass = z.enum(['standard', 'defect', 'factory-change', 'documentation-only']);

export const compiledInvariants = [
  'tests-before-code',
  'red-green-proven',
  'fail-closed',
  'humans-sign',
  'agents-cannot-approve',
  'tier-floor',
  'revision-binding',
  'delivered-equals-verified',
  'no-silent-omission',
] as const;

export const compiledStages = ['S0', 'S1', 'S1b', 'S3', 'S3a', 'S3b', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'] as const;

export const blockerCode = z.enum([
  'ACCEPTANCE_MODIFIED',
  'REQUIRED_CHECK_FAILED',
  'CHECK_UNAVAILABLE',
  'RED_RUN_PASSED',
  'SIGNATURE_SUBJECT_MISMATCH',
  'SIGNER_NOT_HUMAN',
  'TIER_BELOW_REQUIREMENT',
  'UNAPPROVED_REQUIREMENT',
  'UNTRACED_TEST',
  'MUTATION_BELOW_FLOOR',
  'DELIVERED_STATE_MISMATCH',
  'UNSIGNED_OMISSION',
  'PROCESS_INVARIANT_VIOLATION',
]);
