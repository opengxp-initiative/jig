import { canonicalDigest, canonicalJson, type Digest } from './canonical.ts';
import type { Requirement } from './schemas.ts';

export type InkCheckOutcome = 'pass' | 'fail' | 'not-run' | 'error' | 'unavailable';
export type JigCheckOutcome = 'pass' | 'fail' | 'not-run' | 'unavailable' | 'not-applicable';

/**
 * Approval digest of a requirement file (plan Appendix B & §3.5): computed over RFC 8785 canonical JSON with
 * `externalRefs` stripped so Jira/tracker link updates never invalidate QA's signed requirement approval.
 */
export function requirementApprovalDigest(req: Requirement): Digest {
  const { externalRefs: _externalRefs, ...approved } = req;
  return canonicalDigest(approved);
}

/**
 * Wraps extended Jig v0.4 JSON records (item verdicts, omissions, change metadata) as content-addressed files for
 * Ink v0.1 bundles (`content/sha256-<hex>`), preserving Ink's strict v0.1 schema validation (plan Appendix E.1).
 */
export function toInkSidecar(payload: unknown, mediaType = 'application/json') {
  const text = canonicalJson(payload);
  const bytes = new TextEncoder().encode(text);
  const digest = canonicalDigest(payload);
  const hex = digest.slice('sha256:'.length);
  return {
    mediaType,
    bytes,
    digest,
    contentPath: `content/sha256-${hex}` as const,
  };
}

/**
 * Maps Jig's check outcome to Ink v0.1's strict `outcome` enum (`common.ts` L34).
 * Never maps `not-applicable` or any unrun check to `pass` (JIG-INV-02, JIG-INV-16).
 */
export function mapCheckOutcomeToInk(outcome: JigCheckOutcome): {
  inkOutcome: InkCheckOutcome;
  requiresSignedOmission: boolean;
} {
  if (outcome === 'not-applicable') {
    return { inkOutcome: 'not-run', requiresSignedOmission: true };
  }
  return { inkOutcome: outcome, requiresSignedOmission: outcome === 'not-run' };
}
