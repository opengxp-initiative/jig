import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson, canonicalDigest, digestOf } from '@opengxp/kit';
import { publicKeyPem, fingerprintOf, signerFromPrivateKey, signEnvelope } from '@opengxp/ink-format';
import { GitRegistry } from '@opengxp/jig-registry';
import {
  requirementRecords,
  testCaseApproval,
  syntheticRegistrySigner,
} from '../../../packages/registry/test/fixtures.ts';
import { defaultProcess, processType } from '@opengxp/jig-process';
import { Repository } from '@opengxp/jig-harness';
import { collect } from './controller.ts';
export { collect };
import { pack, verifyBundle, type Authority } from '@opengxp/jig-bundle';
import { demoAuthority } from './demo-tsa.ts';

export function sampleRepository(work: string, scenario = 'fixed', keyDirectory = work) {
  const root = join(work, 'product');
  mkdirSync(root);
  const repo = new Repository(root);
  repo.git('init', '-b', 'main');
  repo.git('config', 'user.name', 'Jig synthetic fixture');
  repo.git('config', 'user.email', 'demo@example.invalid');
  repo.git('config', 'commit.gpgsign', 'false');
  const copy = (from: string, to = from) =>
    copyFileSync(new URL('../../../fixtures/demo-ts/' + from, import.meta.url), join(root, to));
  const file = 'acceptance/reason.test.ts';
  mkdirSync(join(root, 'acceptance'));
  copy(file);
  copy('unit.test.ts');
  copy(scenario === 'green-base' ? 'candidate.ts' : 'baseline.ts', 'record.ts');
  const qa = syntheticRegistrySigner('qa'),
    owner = syntheticRegistrySigner('owner');
  const process = defaultProcess(),
    pin = canonicalDigest(process);
  const signature = signEnvelope(Buffer.from(canonicalJson(process)), [qa], processType);
  mkdirSync(join(root, '.jig'));
  writeFileSync(join(root, '.jig/process.json'), canonicalJson(process));
  writeFileSync(join(root, '.jig/process.json.dsse'), canonicalJson(signature));
  repo.git('add', '--', '.');
  repo.git('commit', '-m', 'Freeze baseline, process and acceptance test');
  const gitSigningKey = join(keyDirectory, 'registry-key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'demo', '-f', gitSigningKey]);
  const allowedSignersFile = join(work, 'allowed_signers');
  writeFileSync(allowedSignersFile, 'demo@example.invalid ' + readFileSync(gitSigningKey + '.pub', 'utf8'));
  const trust = {
    qaKeys: new Map([[qa.keyId, qa.publicKey]]),
    requirementOwnerKeys: new Map([[owner.keyId, owner.publicKey]]),
  };
  const registry = new GitRegistry({ repository: root, allowedSignersFile, trust });
  const r = registry.createRequirement(
    {
      title: 'Reason for a record edit',
      items: ['An approved record rejects an edit with a blank reason.'],
      tier: 2,
      tierRationale: 'Protects the change history.',
      mode: 'controlled',
      links: { clauses: ['Synthetic change-control procedure'] },
    },
    { gitSigningKey, counterSigner: qa },
  );
  registry.approveRequirement(r.id, 1, { gitSigningKey, records: requirementRecords(r, owner, qa) });
  const tc = registry.createTestCase(
    r.id,
    {
      file,
      verifies: [r.items[0].id],
      kind: 'negative',
      preconditions: ['An approved record exists.'],
      expected: 'Reject blank input and accept a reason.',
    },
    { gitSigningKey },
  );
  registry.approveTestCase(tc.id, 1, { gitSigningKey, records: [testCaseApproval(tc, qa)] });
  const base = repo.resolve('HEAD');
  copy(scenario === 'broken' ? 'baseline.ts' : 'candidate.ts', 'record.ts');
  if (scenario === 'tampered') writeFileSync(join(root, file), '// test removed\n');
  repo.git('add', '--', '.');
  repo.git('commit', '--allow-empty', '-m', 'Candidate');
  writeFileSync(join(work, 'qa.pem'), publicKeyPem(qa.publicKey));
  writeFileSync(join(work, 'owner.pem'), publicKeyPem(owner.publicKey));
  const config = join(work, 'trust.json');
  writeFileSync(
    config,
    JSON.stringify(
      {
        qa: join(work, 'qa.pem'),
        owner: join(work, 'owner.pem'),
        allowedSigners: allowedSignersFile,
        processDigest: pin,
        unit: 'unit.test.ts',
      },
      null,
      2,
    ) + '\n',
  );
  return { repo, registry, base, head: repo.resolve('HEAD'), qa: qa.publicKey, pin };
}
export async function demo(out: string, scenario = 'fixed', container = false) {
  if (!['fixed', 'broken', 'green-base', 'tampered'].includes(scenario)) throw new Error('Invalid demo scenario');
  const work = mkdtempSync(join(tmpdir(), 'jig-demo-'));
  try {
    const assessment = collect(sampleRepository(work, scenario), undefined, container);
    return await exportLocal(assessment, out, 'demo');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// This profile cannot issue a human approval or a release. It provides portable local evidence.
export async function exportLocal(
  assessment: ReturnType<typeof collect>,
  out: string,
  name = 'assessment',
  external?: Authority,
) {
  const work = mkdtempSync(join(tmpdir(), 'jig-seal-'));
  try {
    const key = () => signerFromPrivateKey(generateKeyPairSync('ed25519').privateKey);
    const keys = { root: key(), controller: key(), anchor: key(), policy: key() };
    const authority = external ?? demoAuthority(work);
    const { bundle, review, trail, policyDigest } = await pack(
      assessment,
      keys,
      authority,
      external ? 'external' : 'synthetic',
    );
    mkdirSync(out, { mode: 0o700 });
    const save = (name: string, data: Uint8Array | string) =>
      writeFileSync(join(out, name), data, { flag: 'wx', mode: 0o600 });
    save(name + '.ink', bundle.bytes);
    save(name + '-root.pem', publicKeyPem(keys.root.publicKey));
    save('events.jsonl', trail.jsonl);
    save(
      'handoff.json',
      canonicalJson({
        schema: 'jig.handoff/v1',
        bundle: digestOf(bundle.bytes),
        root: fingerprintOf(keys.root.publicKey),
        policy: policyDigest,
        process: canonicalDigest(assessment.process),
        registry: canonicalDigest(assessment.registry),
        checkpoint: review.checkpoint,
        base: assessment.run.subject.base,
        commit: assessment.run.subject.head,
        timestampTrust: digestOf(authority.trustedRoot),
        timestampSource: review.timestampSource,
      }) + '\n',
    );
    save('assessment.json', canonicalJson(review) + '\n');
    const verification = verifyBundle(join(out, name + '.ink'), join(out, name + '-root.pem'));
    return { review, verification, bundleDigest: digestOf(bundle.bytes) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
