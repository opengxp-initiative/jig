import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// @req JIG-FR-12 JIG-INV-12
test('the offline job accepts one image, no extra commands, host mounts or environment forwarding', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jig-job-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync('/bin/echo', join(dir, 'docker'));
  const launch = (...args: string[]) =>
    spawnSync('/bin/sh', ['deploy/run-job.sh', ...args], { encoding: 'utf8', env: { PATH: dir } });
  for (const args of [[], ['--privileged'], ['image', 'sh']]) assert.equal(launch(...args).status, 2);
  assert.equal(spawnSync('/bin/sh', ['deploy/job.sh', 'extra']).status, 2);
  const result = launch('jig-job');
  assert.equal(result.status, 0, result.stderr);
  const command = result.stdout.trim().split(' ');
  assert.equal(command.at(-1), 'jig-job');
  for (const required of [
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges=true',
    '--user=1000:1000',
    '--pids-limit=384',
    '--memory=2g',
    '--cpus=2',
    '/tmp:rw,noexec,nosuid,nodev,size=512m,mode=1777',
  ])
    assert(command.includes(required), required);
  assert.doesNotMatch(result.stdout, /--privileged|--mount|--volume|--env|--device|docker\.sock| -[ve] /);
});
