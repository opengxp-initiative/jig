import type { KeyObject } from 'node:crypto';
import { keyIdOf, verifyEnvelope, type Envelope } from '@opengxp/ink-format';
import { canonicalJson, canonicalDigest } from '@opengxp/kit';
import {
  compiledInvariants,
  compiledStages,
  processDefinitionSchema,
  type ProcessDefinition,
} from '@opengxp/jig-schema';

export const processType = 'application/vnd.opengxp.jig.process+json';
export function verifyProcess(
  input: unknown,
  envelope: Envelope,
  qa: KeyObject,
  pin: string,
  executors: ReadonlySet<string> = new Set(),
) {
  const parsed = processDefinitionSchema.safeParse(input);
  if (!parsed.success) throw new Error('PROCESS_INVARIANT_VIOLATION: invalid process definition');
  const p = parsed.data;
  if (
    canonicalDigest(p) !== pin ||
    envelope.payloadType !== processType ||
    envelope.payload !== Buffer.from(canonicalJson(p)).toString('base64') ||
    envelope.signatures.length !== 1 ||
    !verifyEnvelope(envelope, new Map([[keyIdOf(qa), qa]]))
  )
    throw new Error('PROCESS_INVARIANT_VIOLATION: process signature or pin mismatch');
  enforceFloors(p, executors);
  return p;
}
export function enforceFloors(p: ProcessDefinition, executors: ReadonlySet<string> = new Set()) {
  const t2 = p.tiers['2'],
    t3 = p.tiers['3'];
  const ids = new Set<string>(compiledStages);
  for (const step of p.extraSteps) {
    if (ids.has(step.id) || !executors.has(step.id) || step.after === 'S9')
      throw new Error('PROCESS_INVARIANT_VIOLATION: duplicate or unsupported step');
    ids.add(step.id);
  }
  if (
    canonicalJson(p.stages) !== canonicalJson(compiledStages) ||
    canonicalJson(p.invariants) !== canonicalJson(compiledInvariants) ||
    (t2.mutationFloor ?? 0) < 0.7 ||
    (t3.mutationFloor ?? 0) < 0.85 ||
    t2.signatures < 2 ||
    t3.signatures < 2 ||
    !t3.securityReview ||
    t3.passAfterRetry !== 'block' ||
    !t2.passAfterRetry ||
    t2.passAfterRetry === 'allow' ||
    [t2, t3].some(t => t.itemVerdict !== 'per-item' || t.approvalDepth === 'attributable-status') ||
    p.proposals.dwellTimeSeconds['2'] < 120 ||
    p.proposals.dwellTimeSeconds['3'] < 300 ||
    p.repairLoopLimit > 3 ||
    p.preApprovedNotApplicable.some(
      r => r.check !== 'mutation' || r.tiers.some(t => t > 1) || !r.when.trim() || !r.rationale.trim(),
    )
  )
    throw new Error('PROCESS_INVARIANT_VIOLATION: weakened mandatory controls');
}
export function defaultProcess(): ProcessDefinition {
  return processDefinitionSchema.parse({
    schema: 'jig.process/v1',
    id: 'local-review',
    version: 1,
    invariants: compiledInvariants,
    stages: compiledStages,
    extraSteps: [],
    tiers: {
      '1': { mutationFloor: null, signatures: 1, itemVerdict: 'summary', approvalDepth: 'attributable-status' },
      '2': {
        mutationFloor: 0.7,
        signatures: 2,
        passAfterRetry: 'flag',
        itemVerdict: 'per-item',
        approvalDepth: 'full-ceremony',
      },
      '3': {
        mutationFloor: 0.85,
        signatures: 2,
        securityReview: true,
        passAfterRetry: 'block',
        itemVerdict: 'per-item',
        approvalDepth: 'full-ceremony',
        openQuestions: 'proposed-only',
      },
    },
    proposals: { 'requirement-draft': 'off', tier: 'off', impact: 'off', dwellTimeSeconds: { '2': 120, '3': 300 } },
    preApprovedNotApplicable: [],
    changeClasses: ['standard', 'defect'],
    wipLimit: 1,
    interruptedRuns: 'abandon-and-restart',
    auditorDryRun: 'required-before-first-audit',
    repairLoopLimit: 3,
  });
}
