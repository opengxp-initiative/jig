import { createHash } from 'node:crypto';
import { createRecord, GENESIS, signerFromSeed, type Signer } from '@opengxp/ink-format';
import { canonicalDigest, canonicalJson, digestOf } from '@opengxp/kit';
import { type Requirement, type TestCase } from '../../schema/src/index.ts';
import { registryApprovalRequest } from '../src/index.ts';

const fixturePolicy = { id: 'jig-fixture', version: '1', digest: digestOf('jig-fixture-policy') };
const encoder = new TextEncoder();

export type SyntheticApprovalContext = {
  trail?: string;
  seq?: number;
  prev?: string;
  policy?: { id: string; version: string; digest: string };
};

export const syntheticRegistryEvidence = {
  webauthn: encoder.encode(canonicalJson({ nonBindingPilot: true, kind: 'synthetic-webauthn' })),
  oidc: encoder.encode(canonicalJson({ nonBindingPilot: true, kind: 'synthetic-oidc' })),
};

export function requirementRecords(object: Requirement, owner: Signer, qa: Signer, options?: SyntheticApprovalContext) {
  const approved = approval(object, 'requirement-approval', owner, options);
  const risk = approval(object, 'risk-classification', qa, next(options, approved.digest, 1));
  const classification = createRecord(
    {
      predicate: 'risk-classification',
      subject: registryApprovalRequest(object).subject,
      body: {
        header: header(qa, 'qa', next(options, risk.digest, 2)),
        item: {
          kind: 'requirement',
          id: object.id,
          version: object.version,
          digest: `sha256:${risk.statement.subject[0].digest.sha256}`,
        },
        tier: object.tier,
        rationale: object.tierRationale,
        method: 'Fixture review',
        proposedBy: { kind: 'person', id: 'fixture-owner' },
        decision: risk.digest,
      },
    },
    qa,
  );
  return [approved.bytes, risk.bytes, classification.bytes];
}

export function testCaseApproval(object: TestCase, qa: Signer, options?: SyntheticApprovalContext): Uint8Array {
  return approval(object, 'test-case-approval', qa, options).bytes;
}

function approval(
  object: Requirement | TestCase,
  purpose: Parameters<typeof registryApprovalRequest>[1],
  signer: Signer,
  options: SyntheticApprovalContext = {},
) {
  const binding = registryApprovalRequest(object, purpose);
  const recordHeader = header(signer, binding.role, options);
  const manifest = {
    authMode: 'passkey+idp' as const,
    class: binding.class,
    meaning: binding.meaning,
    signer: { role: binding.role, name: binding.role, userId: `fixture-${binding.role}` },
    policy: recordHeader.policy,
    subjects: binding.subjects,
    requestId: `non-binding-pilot-${recordHeader.trail.seq}`,
    signedAt: recordHeader.issuedAt,
    timeZone: 'UTC',
  };
  const manifestDigest = canonicalDigest(manifest);
  return createRecord(
    {
      predicate: 'approval-signature',
      subject: binding.subject,
      body: {
        header: recordHeader,
        manifest,
        manifestDigest,
        chain: { seq: recordHeader.trail.seq, prev: recordHeader.trail.prev },
        authentication: [
          {
            method: 'webauthn',
            credentialId: 'fixture',
            userVerified: true,
            challenge: manifestDigest,
            assertion: digestOf(syntheticRegistryEvidence.webauthn),
          },
          {
            method: 'oidc',
            idToken: digestOf(syntheticRegistryEvidence.oidc),
            nonce: manifestDigest,
            amr: ['fixture'],
            authTime: recordHeader.issuedAt,
          },
        ],
      },
    },
    signer,
  );
}

function header(signer: Signer, role: string, options: SyntheticApprovalContext) {
  const { seq = 1, prev = GENESIS, trail = 'jig-non-binding-pilot', policy = fixturePolicy } = options;
  return {
    recordId: `ink:fixture/${seq}`,
    system: 'jig-fixture',
    issuedAt: '2026-01-01T00:00:00Z',
    issuer: { kind: 'person' as const, id: `fixture-${role}`, keyId: signer.keyId },
    trail: { name: trail, seq, prev },
    policy,
  };
}

export function syntheticRegistrySigner(role: string) {
  return signerFromSeed(createHash('sha256').update(`jig registry test key ${role}`).digest());
}

function next(
  options: SyntheticApprovalContext | undefined,
  previous: string,
  offset: number,
): SyntheticApprovalContext {
  return { ...options, seq: (options?.seq ?? 1) + offset, prev: previous };
}
