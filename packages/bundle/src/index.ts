import { matchEvidence } from './replay.ts';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalDigest, canonicalJson, digestOf, sha256Hex, type Digest } from '@opengxp/kit';
import {
  createAnchor,
  createRecord,
  Emitter,
  publicKeyPem,
  readBundle,
  sealBundle,
  type Signer,
  type Predicate,
  type TimestampAuthority,
  type InkRecord,
} from '@opengxp/ink-format';
import { checkTrail, trailOf } from '@opengxp/jig-trail';
import type { Assessment, Gate } from '@opengxp/jig-policy';
import { evaluate } from '@opengxp/jig-policy';

export { matchEvidence };

export type PackageKeys = { root: Signer; policy: Signer; controller: Signer; anchor: Signer };
export type Authority = { stamp: TimestampAuthority; trustedRoot: Uint8Array };
export type Review = {
  schema: 'jig.review/v1';
  nonBindingPilot: true;
  timestampSource?: 'external' | 'synthetic';
  assessment: Assessment;
  gate: Gate;
  checkpoint: Digest;
};
const system = 'jig-local';
const issuer = { kind: 'controller' as const, id: 'jig-local' };
const now = () => new Date().toISOString();
const mediaType = 'application/vnd.opengxp.jig.review+json';

export async function pack(
  assessment: Assessment,
  keys: PackageKeys,
  authority?: Authority,
  timestampSource: 'external' | 'synthetic' = 'synthetic',
) {
  if (new Set(Object.values(keys).map(k => k.keyId)).size !== 4)
    throw new Error('Keys for authority, policy, controller and anchor must differ');
  const gate = evaluate(assessment);
  const { run, requirements } = assessment;
  const { head, tree, base } = run.subject;
  const subject = [{ name: system, digest: { gitCommit: head, gitTree: tree, sha256: gate.subject.slice(7) } }];
  const contents = new Map<Digest, { bytes: Uint8Array; mediaType: string }>();
  const store = (value: unknown, type = 'application/json') => {
    const bytes = Buffer.from(typeof value === 'string' ? value : canonicalJson(value));
    const digest = digestOf(bytes);
    contents.set(digest, { bytes, mediaType: type });
    return digest;
  };
  const trail = trailOf(eventsOf(assessment, gate));
  const trailDigest = store(trail.jsonl, 'application/x-ndjson');
  const review: Review = {
    schema: 'jig.review/v1',
    nonBindingPilot: true,
    timestampSource,
    assessment,
    gate,
    checkpoint: trail.head,
  };
  const reviewDigest = store(review, mediaType);
  const config = { id: assessment.process.id, digest: store(assessment.process) };
  const policy = createRecord(
    {
      predicate: 'policy',
      subject: [{ name: 'process', digest: { sha256: config.digest.slice(7) } }],
      body: {
        header: {
          recordId: 'ink:jig/policy',
          system,
          issuedAt: now(),
          issuer: { kind: 'person', id: 'local-test-policy', keyId: keys.policy.keyId },
        },
        id: 'jig-local-evidence',
        version: '1',
        meanings: ['Recorded for review'],
        signatureClasses: [],
        rules: [
          { id: 'change', rule: 'count', params: { kind: 'change-record', min: 1, max: 1 } },
          { id: 'tests', rule: 'require', params: { kind: 'requirement-verification', result: 'pass' } },
          {
            id: 'receipts',
            rule: 'link',
            params: { kind: 'requirement-verification', field: 'receipts', to: 'check-receipt' },
          },
        ],
      },
    },
    keys.policy,
  );
  const policyRef = { id: 'jig-local-evidence', version: '1', digest: policy.digest };
  const emitter = new Emitter({
    system,
    issuer,
    trail: { name: 'assessment' },
    signer: keys.controller,
    policy: policyRef,
  });
  const opts = { subject, checkpoint: trail.head };
  const refs = requirements.map(r => ({ id: r.id, version: r.version, digest: store(r) }));
  const change = emitter.emit(
    'change-record',
    {
      changeId: head,
      base: { gitCommit: base },
      requirements: refs,
      tier: assessment.tier,
      mode: 'exploratory',
      impactAssessment: { text: reviewDigest },
    },
    opts,
  );

  const receipts = run.receipts.map(r =>
    emitter.emit(
      'check-receipt',
      {
        check: { id: r.id, kind: 'test' },
        command: { argv: r.argv, cwdTree: r.tree },
        environment: run.subject.environment,
        exitCode: r.exitCode,
        result: r.result,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        outputs: {
          stdout: store(r.stdout, 'text/plain'),
          stderr: store(r.stderr, 'text/plain'),
          artifacts: [store(r), trailDigest],
        },
      },
      { subject: [{ name: system, digest: { gitCommit: r.commit, gitTree: r.tree } }], checkpoint: trail.head },
    ),
  );
  const records: InkRecord[] = [change, ...receipts];
  for (const ref of refs) {
    const paths = new Set(assessment.trace.requirements.find(r => r.id === ref.id)?.tests.map(t => t.path));
    const tests = run.pairs
      .filter(p => paths.has(p.path))
      .map(p => ({ id: p.path, baseline: p.red.result, candidate: p.green.result, log: store(p) }));
    if (!tests.length) continue;
    const first = run.receipts[0],
      last = run.receipts.at(-1)!;
    records.push(
      emitter.emit(
        'requirement-verification',
        {
          requirement: ref,
          riskTier: assessment.tier,
          tests,
          runner: { id: 'jig-local', version: '0.1.0' },
          factoryConfig: config,
          receipts: receipts.map(r => r.digest),
          result: gate.checks === 'pass' ? 'pass' : 'fail',
          startedAt: first.startedAt,
          finishedAt: last.finishedAt,
          ...(run.mutationScore === null
            ? {}
            : {
                mutation: {
                  scope: 'changed TS comparison and boolean operators',
                  score: run.mutationScore,
                  floor: assessment.process.tiers[assessment.tier].mutationFloor ?? 0,
                },
              }),
        },
        opts,
      ),
    );
  }
  const anchor = await createAnchor({
    trail: { name: emitter.head.name, seq: emitter.head.seq, head: emitter.head.digest },
    signer: keys.anchor,
    index: 1,
    anchoredAt: now(),
    tsa: authority?.stamp,
  });
  const bundle = sealBundle({
    system,
    subject,
    policy: policyRef,
    policies: [policy],
    records,
    contents: [...contents.values()],
    anchors: [anchor],
    authorizations: authorizations(keys, authority),
    trustedRoot: authority?.trustedRoot,
    rootPublicKeyPem: publicKeyPem(keys.root.publicKey),
    bindingClasses: [],
    producer: { name: 'jig-local', version: '0.1.0' },
    header: { recordId: 'ink:jig/export', issuer, issuedAt: now() },
    signer: keys.controller,
  });
  return { bundle, review, trail, policyDigest: policy.digest };
}

function eventsOf(a: Assessment, g: Gate) {
  return [a.run.subject, ...a.run.receipts, g];
}
export function authorizations(
  keys: PackageKeys,
  authority?: Authority,
  profile: 'assessment' | 'qualification' = 'assessment',
) {
  type Auth = Predicate<'authorization'>;
  const grant = (id: string, subject: Auth['subject'], predicates: Auth['grants']['predicates']) =>
    createRecord(
      {
        predicate: 'authorization',
        subject: [{ name: id, digest: { sha256: sha256Hex(canonicalJson(subject)) } }],
        body: {
          header: {
            recordId: 'ink:auth/' + id,
            system,
            issuedAt: now(),
            issuer: { kind: 'authority', id: 'local-root', keyId: keys.root.keyId },
          },
          subject,
          holder: { kind: 'organization', id: system },
          grants: { predicates },
          validFrom: '2020-01-01T00:00:00Z',
        },
      },
      keys.root,
    );
  const key = (s: Signer) => ({
    kind: 'key' as const,
    algorithm: 'ed25519' as const,
    keyId: s.keyId,
    publicKey: s.publicKeySpki,
  });
  return [
    grant('policy', key(keys.policy), ['policy']),
    grant('anchor', key(keys.anchor), ['anchor']),
    grant(
      'controller',
      key(keys.controller),
      profile === 'qualification'
        ? ['bundle', 'factory-qualification']
        : ['bundle', 'change-record', 'check-receipt', 'requirement-verification'],
    ),
    ...(authority ? [grant('tsa', { kind: 'trusted-root', digest: digestOf(authority.trustedRoot) }, [])] : []),
  ];
}

export const defaultVerifier = fileURLToPath(new URL('../../../../ink/rust/target/debug/gxp-ink', import.meta.url));
type Pins = {
  commit?: string;
  policy?: string;
  bundle?: string;
  asOf?: string;
};

// Verify only the Ink envelope here. Each consumer then checks its own record type and contents.
export function verifyInk(
  path: string,
  root: string,
  verifier = process.env.GXP_INK_BIN ?? defaultVerifier,
  expected: Pins = {},
) {
  if (Object.values(expected).some(pin => pin !== undefined && !pin.trim()))
    return { status: 2, reason: 'Verification pins cannot be empty' };
  // Parse the identical bytes only after the independent bounded reader has accepted them.
  const dir = mkdtempSync(join(tmpdir(), 'jig-verify-'));
  try {
    const bytes = readFileSync(path);
    if (expected.bundle && digestOf(bytes) !== expected.bundle)
      return { status: 1, reason: 'Bundle digest differs from the retained receipt' };
    const copy = join(dir, 'bundle.ink');
    writeFileSync(copy, bytes);
    const pins = [
      ...(expected.asOf ? ['--as-of', expected.asOf] : []),
      ...(expected.commit ? ['--expect-commit', expected.commit] : []),
      ...(expected.policy ? ['--expect-policy', expected.policy] : []),
    ];
    const result = spawnSync(
      verifier,
      ['verify', copy, '--trust-root', root.startsWith('sha256:') ? root : resolve(root), ...pins, '--json'],
      { encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024 },
    );
    if (result.error || result.status === null) return { status: 3, reason: 'gxp-ink unavailable or timed out' };
    if (!result.stdout) return { status: 2, reason: result.stderr.trim() };
    const report = JSON.parse(result.stdout);
    if ((result.status === 0) !== (report.result === 'PASS'))
      return { status: result.status || 1, reason: 'Ink exit status conflicts with the verification report' };
    if (result.status !== 0) return { status: result.status, report };
    return { status: 0, report, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function verifyBundle(
  path: string,
  root: string,
  verifier = process.env.GXP_INK_BIN ?? defaultVerifier,
  expected: Pins & { change?: string; process?: string; timestampTrust?: string } = {},
) {
  const { status, reason, bytes, report } = verifyInk(path, root, verifier, expected);
  if (!bytes) return reason !== undefined ? { status, reason } : { status, report };
  try {
    const files = readBundle(bytes);
    const reviews = [...files]
      .filter(([p]) => p.startsWith('content/'))
      .filter(([, v]) => v[0] === 123)
      .flatMap(([, v]) => {
        try {
          const item = JSON.parse(Buffer.from(v).toString());
          return item?.schema === 'jig.review/v1' ? [item as Review] : [];
        } catch {
          return [];
        }
      });
    if (reviews.length !== 1) throw new Error('Expected one Jig review');
    const review = reviews[0];
    const trail = trailOf(eventsOf(review.assessment, review.gate));
    const stored = files.get('content/sha256-' + sha256Hex(trail.jsonl));
    if (!stored) throw new Error('Missing matching trail');
    checkTrail(Buffer.from(stored).toString(), review.checkpoint);
    matchEvidence(files, review, trail.jsonl, expected.timestampTrust);
    if (expected.process && digestOf(canonicalJson(review.assessment.process)) !== expected.process)
      throw new Error('Unexpected process digest');
    const opening = review.assessment.run.subject.change;
    if (expected.change && (!opening || canonicalDigest(opening) !== expected.change))
      return { status: 1, report, reason: 'Unexpected change digest' };
    if (
      review.nonBindingPilot !== true ||
      review.gate.checks !== 'pass' ||
      canonicalJson(evaluate(review.assessment)) !== canonicalJson(review.gate) ||
      !report.summary.subjects.includes('sha256 ' + review.gate.subject.slice(7))
    )
      throw new Error('Review differs from bound assessment');
    return { status: 0, report, review, bundleDigest: digestOf(bytes) };
  } catch {
    return { status: 1, report, reason: 'Jig review, evidence, checkpoint or expected process mismatch' };
  }
}
