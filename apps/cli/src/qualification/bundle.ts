import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createAnchor,
  createRecord,
  Emitter,
  fingerprintOf,
  payloadOf,
  predicateType,
  publicKeyPem,
  readBundle,
  sealBundle,
  signerFromPrivateKey,
} from '@opengxp/ink-format';
import { canonicalJson, digestOf, isDigest } from '@opengxp/kit';
import { authorizations, verifyInk } from '@opengxp/jig-bundle';
import { digest } from '@opengxp/jig-schema';
import { trailOf } from '@opengxp/jig-trail';
import { demoAuthority } from '../demo-tsa.ts';
import { assertInkOutcome } from '../ink-outcome.ts';
import type { Report } from './index.ts';

const system = 'jig-local';
const issuer = { kind: 'controller' as const, id: system };
const kind = 'factory-qualification';
const now = () => new Date().toISOString();
const subjectOf = (value: string) => [{ name: 'jig-qualification', digest: { sha256: value.slice(7) } }];

function record(report: Report) {
  const text = canonicalJson(report);
  const id = digestOf(text);
  const subject = subjectOf(id);
  const sections = [...(report.installation ? ['installation'] : []), ...(report.samples ? ['operational'] : [])];
  assert(sections.length, 'Empty qualification');
  const trail = trailOf(sections.map(section => ({ section, report: id, release: 'blocked' })));
  const checks = sections.map(section => ({
    id: section,
    requirementIds: ['JIG-FR-20'],
    result: 'pass' as const,
    evidence: [
      id,
      digestOf(trail.jsonl),
      ...(section === 'operational'
        ? report.samples!.map(s => {
            assert(isDigest(s.bundle));
            return s.bundle;
          })
        : []),
    ],
  }));
  const body = {
    target: { kind: 'software-factory' as const, id: 'jig-local-preview', version: '0.1.0', digest: id },
    checks,
    verdict: 'pass' as const,
    runner: { version: report.node },
  };
  return { text, trail, subject, body };
}

export async function sealQualification(out: string, report: Report, samples: Map<string, Uint8Array>) {
  const work = mkdtempSync(join(tmpdir(), 'jig-qualification-keys-'));
  try {
    const authority = demoAuthority(work);
    const key = () => signerFromPrivateKey(generateKeyPairSync('ed25519').privateKey);
    const keys = { root: key(), controller: key(), anchor: key(), policy: key() };
    const { subject, body, text, trail } = record(report);
    const policyId = { id: 'jig-qualification-preview', version: '1' };
    const policy = createRecord(
      {
        predicate: 'policy',
        subject,
        body: {
          header: {
            recordId: 'ink:jig/qualification-policy',
            system,
            issuedAt: now(),
            issuer: { kind: 'person', id: 'local-test-policy', keyId: keys.policy.keyId },
          },
          ...policyId,
          meanings: ['Recorded for local review'],
          signatureClasses: [],
          rules: [
            { id: 'one-qualification', rule: 'count', params: { kind, min: 1, max: 1 } },
            { id: 'local-checks', rule: 'for-each', params: { kind, field: 'verdict', equals: 'pass' } },
          ],
        },
      },
      keys.policy,
    );
    const policyRef = { ...policyId, digest: policy.digest };
    const emitter = new Emitter({
      system,
      issuer,
      trail: { name: 'qualification' },
      signer: keys.controller,
      policy: policyRef,
    });
    const qualification = emitter.emit(kind, body, { subject, checkpoint: trail.head });
    const anchor = await createAnchor({
      trail: { name: emitter.head.name, seq: emitter.head.seq, head: emitter.head.digest },
      signer: keys.anchor,
      index: 1,
      anchoredAt: now(),
      tsa: authority.stamp,
    });
    const root = publicKeyPem(keys.root.publicKey);
    const { bytes } = sealBundle({
      system,
      subject,
      policy: policyRef,
      policies: [policy],
      records: [qualification],
      anchors: [anchor],
      contents: [
        { bytes: Buffer.from(text), mediaType: 'application/json' },
        { bytes: Buffer.from(trail.jsonl), mediaType: 'application/x-ndjson' },
        ...[...samples.values()].map(bytes => ({ bytes, mediaType: 'application/octet-stream' })),
      ],
      authorizations: authorizations(keys, authority, 'qualification'),
      trustedRoot: authority.trustedRoot,
      rootPublicKeyPem: root,
      bindingClasses: [],
      producer: { name: system, version: '0.1.0' },
      header: { recordId: 'ink:jig/qualification-export', issuer, issuedAt: now() },
      signer: keys.controller,
    });
    const file = join(out, 'qualification.ink');
    const save = { flag: 'wx', mode: 0o600 };
    writeFileSync(file, bytes, save);
    writeFileSync(join(out, 'qualification-root.pem'), root, save);
    writeFileSync(join(out, 'events.jsonl'), trail.jsonl, save);
    return { file, root: fingerprintOf(keys.root.publicKey), digest: digestOf(bytes) };
  } finally {
    rmSync(work, { force: true, recursive: true });
  }
}

export function readQualification(file: string, root: string, expected: string) {
  const verified = verifyInk(file, root, undefined, { bundle: digest.parse(expected) });
  if (verified.status === 3) throw Object.assign(Error(verified.reason), { code: 'ENOENT' });
  assert(verified.bytes, verified.reason ?? 'Ink refused the qualification');
  assertInkOutcome({ status: verified.status, report: verified.report }, 'pass');
  assert.equal(verified.report.summary.established, 1);
  assert.equal(verified.report.summary.claimed, 0);
  const files = readBundle(verified.bytes);
  const records = [...files].filter(([path]) => path.startsWith('records/'));
  assert.equal(records.length, 1);
  const statement = JSON.parse(Buffer.from(payloadOf(JSON.parse(Buffer.from(records[0][1]).toString()))).toString());
  assert.equal(statement.predicateType, predicateType(kind));
  const { header, ...body } = statement.predicate;
  const content = (id: string) => {
    const value = files.get('content/' + digest.parse(id).replace(':', '-'));
    assert(value && digestOf(value) === id, 'Missing qualification evidence');
    return value;
  };
  const id = body.target.digest;
  const report: Report = JSON.parse(Buffer.from(content(id)).toString());
  const expectedRecord = record(report);
  assert.equal(id, digestOf(expectedRecord.text));
  assert.deepEqual(statement.subject, expectedRecord.subject);
  assert.deepEqual(body, expectedRecord.body);
  assert.equal(header.trail.checkpoint, expectedRecord.trail.head);
  assert.equal(Buffer.from(content(digestOf(expectedRecord.trail.jsonl))).toString(), expectedRecord.trail.jsonl);
  const samples = new Map<string, Uint8Array>();
  for (const sample of report.samples ?? []) samples.set(sample.bundle, content(sample.bundle));
  assert.equal([...files.keys()].filter(p => p.startsWith('content/')).length, samples.size + 2);
  return { report, samples };
}
