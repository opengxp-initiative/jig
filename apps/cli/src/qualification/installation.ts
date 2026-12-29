import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { digestOf } from '@opengxp/kit';
import { digest } from '@opengxp/jig-schema';
import { runtime } from '@opengxp/jig-harness';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const pin = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._\/-]+@[0-9a-f]{40}$/;
const workflow = z.strictObject({
  file: z.string().regex(/^[\w.-]+\.ya?ml$/),
  digest,
  actions: z.array(z.string().regex(pin)).nonempty(),
});

// Accept the simple block style used by this project. Unknown forms require review.
export function workflowPins(file: string, text: string) {
  const actions: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#')) continue;
    if (/\\(?:x|u|U)|<<\s*:/.test(line)) throw Error('Unsupported workflow syntax in ' + file);
    if (!/\buses\b/i.test(line)) continue;
    const ref = /^(?:-\s+)?uses\s*:\s+([^\s]+)(?:\s+#.*)?$/.exec(line)?.[1];
    if (!ref || !pin.test(ref)) throw Error('Expected a commit-pinned uses entry in ' + file);
    actions.push(ref);
  }
  return workflow.parse({ file, digest: digestOf(text), actions });
}

export const installationSchema = z.strictObject({
  git: z.string().regex(/^git version \d/),
  ssh: z.string().regex(/^OpenSSH_/),
  openssl: z.string().regex(/^OpenSSL [34]\./),
  inkRevision: z.string().regex(/^[a-f0-9]{40}$/),
  deploymentImage: z.string().regex(/^node:24\.22\.1-bookworm-slim@sha256:[a-f0-9]{64}$/),
  dependencies: z.record(z.string(), z.string().regex(/^\d+\.\d+\.\d+$/)).refine(v => Object.keys(v).length > 0),
  workflows: z.array(workflow).nonempty(),
  runner: z
    .object({
      image: digest,
      tools: z
        .object({
          node: z.literal('v24.22.1'),
          profile: z.enum(['local-node-executable-digest', 'restricted-fixture-v1']),
          reporter: digest,
          guard: digest.optional(),
        })
        .strict(),
    })
    .strict(),
});

export function installation() {
  const opts = { encoding: 'utf8' as const, timeout: 10000 };
  const version = (file: string, argument: string) => execFileSync(file, [argument], opts).trim();
  const ssh = spawnSync('ssh', ['-V'], opts);
  if (ssh.error) throw ssh.error;
  assert.equal(ssh.status, 0);
  const inkRevision = read('deploy/ink-revision').trim();
  assert.equal(JSON.parse(read('vendor/ink/pin.json')).commit, inkRevision, 'Ink source pins differ');
  execFileSync(process.execPath, [join(root, 'scripts/sync-ink.mjs'), '--check'], opts);
  const dependencies: Record<string, string> = JSON.parse(read('package.json')).dependencies;
  const packages = JSON.parse(read('package-lock.json')).packages;
  assert.deepEqual(packages[''].dependencies, dependencies);
  for (const [name, version] of Object.entries(dependencies)) {
    const key = 'node_modules/' + name;
    const entry = packages[key];
    assert.equal((entry.link ? packages[entry.resolved] : entry).version, version, 'Lock mismatch for ' + name);
    const installed = JSON.parse(read(key + '/package.json'));
    assert.equal(installed.name, name);
    assert.equal(installed.version, version, 'Installed version mismatch for ' + name);
  }
  const dir = join(root, '.github/workflows');
  const workflows = readdirSync(dir)
    .filter(file => /\.ya?ml$/i.test(file))
    .sort()
    .map(file => {
      const path = join(dir, file);
      assert(lstatSync(path).isFile(), 'Expected a regular workflow file');
      return workflowPins(file, readFileSync(path, 'utf8'));
    });
  const images = read('deploy/Dockerfile')
    .split(/\r?\n/)
    .filter(line => /^\s*FROM\s/i.test(line));
  assert.equal(images.length, 1);
  return installationSchema.parse({
    git: version('git', '--version'),
    ssh: (ssh.stderr || ssh.stdout).trim(),
    openssl: version('openssl', 'version'),
    inkRevision,
    dependencies,
    workflows,
    runner: runtime(false),
    deploymentImage: images[0].replace(/^FROM /, ''),
  });
}

export const toolSchema = z.strictObject({
  verifier: z.string().regex(/^gxp-ink \d+\.\d+\.\d+ \(spec ink\/v0\.1\)$/),
  verifierDigest: digest,
  lockfile: digest,
  node: z.string().regex(/^v24\./),
});

export function tools(bin: string) {
  const verifier = execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim();
  return toolSchema.parse({
    verifier,
    verifierDigest: digestOf(readFileSync(bin)),
    lockfile: digestOf(read('package-lock.json')),
    node: process.version,
  });
}
