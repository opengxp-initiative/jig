import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalDigest, digestOf } from '@opengxp/kit';
import { defaultVerifier } from '@opengxp/jig-bundle';
import { collect, exportLocal, sampleRepository } from '../apps/cli/src/demo.ts';
import { demoAuthority } from '../apps/cli/src/demo-tsa.ts';
import { authorityFrom, receive } from '../apps/cli/src/handoff.ts';

// @req JIG-FR-14
test('recipient independently checks the QA signature, timestamp evidence and retained pins', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'jig-handoff-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const assessment = collect(sampleRepository(dir));
  const operator = join(dir, 'operator');
  mkdirSync(operator);
  demoAuthority(operator);
  const rootPem = readFileSync(join(operator, 'root.pem'), 'utf8');
  const settings = {
    endpoint: 'https://tsa.example/stamp',
    rootPem,
    expectedRoot: digestOf(new X509Certificate(rootPem).raw),
  };
  const config = join(operator, 'settings.json');
  writeFileSync(config, JSON.stringify({ ...settings, expectedRoot: canonicalDigest('wrong') }));
  assert.throws(() => authorityFrom(config), /pinned/);
  writeFileSync(config, JSON.stringify(settings));
  const offline = authorityFrom(config, async () => new Response(null, { status: 503 }));
  const out = join(dir, 'out');
  await assert.rejects(exportLocal(assessment, out, 'assessment', offline), /Timestamp/);
  assert(!existsSync(out));
  // Exercise the real RFC 3161 path with local test certificates and only the transport replaced.
  const authority = authorityFrom(config, async (url, init) => {
    assert.equal(String(url), settings.endpoint);
    writeFileSync(join(operator, 'serial'), '01\n');
    writeFileSync(join(operator, 'request.tsq'), init!.body as Buffer);
    const reply = execFileSync(
      'openssl',
      [
        'ts',
        '-reply',
        '-config',
        'openssl.cnf',
        '-queryfile',
        'request.tsq',
        '-signer',
        'tsa.pem',
        '-inkey',
        'tsa.key',
        '-chain',
        'root.pem',
      ],
      { cwd: operator, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return new Response(new Uint8Array(reply), { headers: { 'content-type': 'application/timestamp-reply' } });
  });
  const { verification } = await exportLocal(assessment, out, 'assessment', authority);
  const qa = readFileSync(join(dir, 'qa.pem'), 'utf8');
  const pins = JSON.parse(readFileSync(join(out, 'handoff.json'), 'utf8'));
  const asOf = new Date().toISOString();
  const file = join(out, 'assessment.ink');
  assert.throws(() => receive(file, { ...pins, policy: undefined }, qa, asOf));
  assert.throws(() => receive(file, pins, qa, '2999-01-01T00:00:00Z'));
  const { trustedRoot } = authorityFrom(config);
  assert.equal(receive(file, pins, qa, asOf).status, 1);
  assert.equal(receive(file, pins, qa, asOf, Buffer.from('different CA')).status, 1);
  const result = receive(file, pins, qa, asOf, trustedRoot);
  assert.equal(result.release, 'blocked');
  if (!existsSync(process.env.GXP_INK_BIN ?? defaultVerifier)) {
    assert.equal(verification.status, 3);
    assert.equal(result.status, 3);
    return;
  }
  assert.equal(result.status, 0, JSON.stringify(result));
  assert.equal(result.timestampSourceDeclared, 'external');
  assert.equal(receive(file, pins, readFileSync(join(dir, 'owner.pem'), 'utf8'), asOf, trustedRoot).status, 1);
  assert.notEqual(receive(file, pins, qa, '2000-01-01T00:00:00Z', trustedRoot).status, 0);
  for (const key of [
    'bundle',
    'root',
    'policy',
    'process',
    'checkpoint',
    'registry',
    'timestampTrust',
    'base',
    'commit',
    'timestampSource',
  ]) {
    const wrong =
      key === 'timestampSource'
        ? 'synthetic'
        : ['base', 'commit'].includes(key)
          ? '0'.repeat(40)
          : canonicalDigest('wrong');
    assert.notEqual(
      receive(file, { ...pins, [key]: wrong }, qa, asOf, key === 'timestampSource' ? undefined : trustedRoot).status,
      0,
      key,
    );
  }
});
