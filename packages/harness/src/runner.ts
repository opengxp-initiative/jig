import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DIGEST_PREFIX, digestOf, type Digest } from '@opengxp/kit';

const reporter = fileURLToPath(new URL('./reporter.mjs', import.meta.url));
const guard = fileURLToPath(new URL('./fixture-guard.mjs', import.meta.url));
export const image = 'node@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205';
const staging = fileURLToPath(new URL('../../../test-report', import.meta.url));

export function stagingDirectory() {
  mkdirSync(staging, { recursive: true, mode: 0o700 });
  if (!lstatSync(staging).isDirectory()) throw new Error('Expected regular container staging directory');
  return staging;
}
export function runtime(container: boolean) {
  const restricted = !container && restrictedJob();
  return {
    image: container ? (image.slice(5) as Digest) : executableDigest(),
    tools: {
      node: container ? 'v24.22.1' : process.version,
      profile: container ? 'docker-offline-v1' : restricted ? 'restricted-fixture-v1' : 'local-node-executable-digest',
      reporter: digestOf(readFileSync(reporter)),
      ...(restricted ? { guard: digestOf(readFileSync(guard)) } : {}),
    },
  };
}

function restrictedJob() {
  if (process.env.JIG_OFFLINE_JOB === undefined) return false;
  if (process.env.JIG_OFFLINE_JOB !== '1') throw Error('Invalid offline job profile');
  return true;
}

export function fixtureEnvironment(cwd: string, testDriver = false) {
  const env = { PATH: process.env.PATH, TZ: 'UTC', LANG: 'C' };
  if (!restrictedJob()) return env;
  // Node's file permissions follow links. These disposable fixtures contain only ordinary files and directories.
  for (const entry of readdirSync(cwd, { recursive: true, withFileTypes: true }))
    if (!entry.isFile() && !entry.isDirectory()) throw Error('Unsafe fixture entry');
  const options = ['--permission', '--allow-fs-read=.'];
  // Only the parent test driver needs to fork. The preload drops this grant before any test module runs.
  if (testDriver)
    options.push(
      '--allow-child-process',
      '--allow-fs-read=' + reporter,
      '--allow-fs-read=' + guard,
      '--import=' + guard,
    );
  return { ...env, NODE_OPTIONS: options.map(arg => JSON.stringify(arg)).join(' ') };
}

// Re-read the executable for each assessment without retaining an executable-sized buffer.
function executableDigest(): Digest {
  const hash = createHash('sha256');
  const chunk = Buffer.alloc(1024 * 1024);
  const fd = openSync(process.execPath, 'r');
  try {
    let length;
    while ((length = readSync(fd, chunk)) > 0) hash.update(chunk.subarray(0, length));
    return `${DIGEST_PREFIX}${hash.digest('hex')}`;
  } finally {
    closeSync(fd);
  }
}

export function containerArgs(name: string, cwd: string, file: string) {
  if ([cwd, reporter].some(p => /[,"\r\n]/.test(p))) throw new Error('Unsupported Docker mount path');
  const uid = process.getuid?.() || 65534;
  return [
    'run',
    '--rm',
    '--name',
    name,
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges=true',
    '--user',
    uid + ':' + (process.getgid?.() || 65534),
    '--pids-limit=96',
    '--memory=384m',
    '--cpus=1',
    '--workdir=/product',
    '--mount',
    'type=bind,src=' + cwd + ',dst=/product,readonly',
    '--mount',
    'type=bind,src=' + reporter + ',dst=/jig/reporter.mjs,readonly',
    '--entrypoint=node',
    image,
    '--test',
    '--test-reporter=/jig/reporter.mjs',
    file,
  ];
}
export function execute(cwd: string, file: string, container: boolean) {
  const options = {
    cwd,
    encoding: 'utf8' as const,
    timeout: 20000,
    killSignal: 'SIGKILL' as const,
    maxBuffer: 1024 * 1024,
  };
  if (!container)
    return spawnSync(process.execPath, ['--test', '--test-reporter=' + reporter, file], {
      ...options,
      env: fixtureEnvironment(cwd, true),
    });
  const name = 'jig-' + randomUUID();
  const result = spawnSync('docker', containerArgs(name, cwd, file), options);
  if (result.error || result.signal) spawnSync('docker', ['rm', '--force', name], { timeout: 10000, stdio: 'ignore' });
  return result;
}
