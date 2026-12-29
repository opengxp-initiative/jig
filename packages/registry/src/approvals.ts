import type { KeyObject } from 'node:crypto';
import {
  PAYLOAD_TYPE,
  STATEMENT_TYPE,
  envelopeBytes,
  keyIdOf,
  payloadOf,
  predicateSchemas,
  predicateType,
  signEnvelope,
  verifyEnvelope,
  type Envelope,
  type Signer,
} from '@opengxp/ink-format';
import { canonicalDigest, canonicalJson, digestOf } from '@opengxp/kit';
import { type Requirement, type TestCase } from '../../schema/src/index.ts';
import { RECORDS, registryDigest, RegistryError } from './model.ts';

export type RegistryTrust = {
  qaKeys: ReadonlyMap<string, KeyObject>;
  requirementOwnerKeys: ReadonlyMap<string, KeyObject>;
};

const COUNTER_TYPE = 'application/vnd.opengxp.jig.requirement-counter+json';
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const keyIdPattern = /^ed25519:[0-9a-f]{16}$/;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

const classes = {
  'requirement-approval': { role: 'requirement-owner', meaning: 'approved: requirement owner' },
  'risk-classification': { role: 'qa', meaning: 'approved: risk classification' },
  'test-case-approval': { role: 'qa', meaning: 'approved: test case' },
} as const;

export function registryApprovalRequest(
  object: Requirement | TestCase,
  purpose: keyof typeof classes = object.schema === 'jig.test-case/v1' ? 'test-case-approval' : 'requirement-approval',
) {
  const sha256 = registryDigest(object).slice('sha256:'.length);
  const manifestSubject: Record<string, string> = { name: object.id, sha256 };
  if (object.schema === 'jig.test-case/v1') manifestSubject.testDigest = object.testDigest;
  return {
    class: purpose,
    ...classes[purpose],
    subject: [{ name: object.id, digest: { sha256 } }],
    subjects: [manifestSubject],
  };
}

export function signRequirementCounter(
  counter: { schema: 'jig.requirement-counter/v1'; nextId: number },
  signer: Signer,
) {
  return envelopeBytes(signEnvelope(encoder.encode(canonicalJson(counter)), [signer], COUNTER_TYPE));
}

export function verifyRequirementCounter(counter: unknown, envelope: Uint8Array, trust: RegistryTrust) {
  const payload = verifiedPayload(envelope, COUNTER_TYPE, trust.qaKeys);
  if (payload.text !== canonicalJson(counter))
    throw new Error('The QA signature does not bind the requirement counter');
}

export function recordPath(digest: string) {
  if (!digestPattern.test(digest)) throw new Error('Invalid registry record digest');
  return `${RECORDS}/${digest.replace(':', '-')}.dsse.json`;
}

export function verifyRegistryApproval(
  object: Requirement | TestCase,
  records: readonly Uint8Array[],
  trust: RegistryTrust,
) {
  if (object.schema === 'jig.test-case/v1') {
    if (records.length !== 1) throw new Error('A test case needs one QA approval record');
    verifyApproval(records[0], object, 'test-case-approval', trust.qaKeys);
    return;
  }
  if (records.length !== 3)
    throw new Error('A requirement needs owner approval, QA risk approval, and risk classification');
  const owner = verifyApproval(records[0], object, 'requirement-approval', trust.requirementOwnerKeys);
  const qa = verifyApproval(records[1], object, 'risk-classification', trust.qaKeys);
  if (owner.keyId === qa.keyId || owner.userId === qa.userId)
    throw new Error('Requirement owner and QA risk approval need independent signers');
  verifyClassification(records[2], records[1], object, trust.qaKeys);
}

export function approvalError(object: Requirement | TestCase, cause: unknown): RegistryError {
  const code = object.schema === 'jig.test-case/v1' ? 'UNAPPROVED_TEST_CASE' : 'UNAPPROVED_REQUIREMENT';
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new RegistryError(code, `${object.id}@v${object.version}: ${detail}`, { cause });
}

function verifyApproval(
  bytes: Uint8Array,
  object: Requirement | TestCase,
  purpose: keyof typeof classes,
  trust: ReadonlyMap<string, KeyObject>,
) {
  const payload = verifiedPayload(bytes, PAYLOAD_TYPE, trust);
  const binding = registryApprovalRequest(object, purpose);
  const raw = requireStatement(payload.text, 'approval-signature', binding.subject);
  const body = predicateSchemas['approval-signature'].parse(raw);
  const { manifest } = body;
  requireIssuer(body.header.issuer, payload.keyId);
  if (
    manifest.class !== purpose ||
    manifest.meaning !== binding.meaning ||
    manifest.signer.role !== binding.role ||
    !sameJson(manifest.subjects, binding.subjects) ||
    !sameJson(manifest.policy, body.header.policy) ||
    canonicalDigest(manifest) !== body.manifestDigest ||
    body.chain.seq !== body.header.trail.seq ||
    body.chain.prev !== body.header.trail.prev
  ) {
    throw new Error(`The ${purpose} record does not bind the expected subject, signer role and chain`);
  }
  const webauthn = body.authentication.find(evidence => evidence.method === 'webauthn');
  const oidc = body.authentication.find(evidence => evidence.method === 'oidc');
  if (
    webauthn?.challenge !== body.manifestDigest ||
    (manifest.authMode === 'passkey+idp' ? oidc?.nonce !== body.manifestDigest : body.authentication.length !== 1)
  )
    throw new Error('The recorded authentication components do not bind the signature manifest');
  return { keyId: payload.keyId, userId: manifest.signer.userId };
}

function verifyClassification(
  bytes: Uint8Array,
  decision: Uint8Array,
  requirement: Requirement,
  trust: ReadonlyMap<string, KeyObject>,
) {
  const { text, keyId } = verifiedPayload(bytes, PAYLOAD_TYPE, trust);
  const raw = requireStatement(text, 'risk-classification', registryApprovalRequest(requirement).subject);
  const body = predicateSchemas['risk-classification'].parse(raw);
  requireIssuer(body.header.issuer, keyId);
  if (
    body.item.kind !== 'requirement' ||
    body.item.id !== requirement.id ||
    body.item.version !== requirement.version ||
    body.item.digest !== registryDigest(requirement) ||
    body.tier !== requirement.tier ||
    body.rationale !== requirement.tierRationale ||
    body.decision !== digestOf(decision)
  )
    throw new Error('The signed risk classification does not bind the requested tier and QA decision');
}

function requireStatement(
  text: string,
  predicate: 'approval-signature' | 'risk-classification',
  subject: { name: string; digest: { sha256: string } }[],
): unknown {
  const statement = JSON.parse(text);
  if (
    !exactKeys(statement, ['_type', 'subject', 'predicateType', 'predicate']) ||
    statement._type !== STATEMENT_TYPE ||
    statement.predicateType !== predicateType(predicate) ||
    !sameJson(subject, statement.subject)
  )
    throw new Error(`The in-toto statement does not bind the expected ${predicate} subject`);
  return statement.predicate;
}

function requireIssuer(issuer: { kind: string; keyId: string }, signingKey: string) {
  if (issuer.keyId !== signingKey || (issuer.kind !== 'person' && issuer.kind !== 'service'))
    throw new Error('Approval records require a human or authorized signing service issuer');
}

function verifiedPayload(bytes: Uint8Array, payloadType: string, keys: ReadonlyMap<string, KeyObject>) {
  const raw = decoder.decode(bytes);
  const envelope: Envelope = JSON.parse(raw);
  if (
    !exactKeys(envelope, ['payload', 'payloadType', 'signatures']) ||
    raw !== canonicalJson(envelope) ||
    envelope.payloadType !== payloadType ||
    !validBase64(envelope.payload) ||
    !Array.isArray(envelope.signatures) ||
    envelope.signatures.length !== 1
  ) {
    throw new Error('Registry records require one canonical DSSE signature');
  }
  const signature = envelope.signatures[0];
  if (!exactKeys(signature, ['keyid', 'sig']) || !keyIdPattern.test(signature.keyid) || !validBase64(signature.sig))
    throw new Error('Invalid registry signature format');
  const key = keys.get(signature.keyid);
  if (!key || keyIdOf(key) !== signature.keyid || !verifyEnvelope(envelope, new Map([[signature.keyid, key]])))
    throw new Error('Registry signature is invalid or its issuer is untrusted');
  const text = decoder.decode(payloadOf(envelope));
  if (canonicalJson(JSON.parse(text)) !== text) throw new Error('Registry signature payload is not canonical JSON');
  return { text, keyId: signature.keyid };
}

function exactKeys(value: unknown, keys: string[]) {
  return Boolean(value && typeof value === 'object' && sameJson(Object.keys(value).sort(), [...keys].sort()));
}

function validBase64(value: unknown) {
  return typeof value === 'string' && value.length > 0 && Buffer.from(value, 'base64').toString('base64') === value;
}

function sameJson(left: unknown, right: unknown) {
  return canonicalJson(left) === canonicalJson(right);
}
