import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export class Repository {
  constructor(readonly root: string) {}
  git(...args: string[]) {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '--no-replace-objects', ...args], {
      cwd: this.root,
      encoding: 'utf8',
      timeout: 30000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  resolve(ref: string) {
    return this.git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
  }
  tree(hash: string) {
    return this.git('rev-parse', '--verify', '--end-of-options', hash + '^{tree}').trim();
  }
  files(hash: string, dir: string) {
    return this.git('ls-tree', '-rz', '--name-only', hash, '--', dir).split('\0').filter(Boolean);
  }
  read(hash: string, file: string) {
    if (!/^100(644|755) blob /.test(this.git('ls-tree', hash, '--', file)))
      throw new Error('Expected regular file: ' + file);
    return this.git('cat-file', 'blob', hash + ':' + file);
  }
  worktree<T>(hash: string, run: (path: string) => T, parent = tmpdir()): T {
    const path = mkdtempSync(join(parent, 'jig-run-'));
    let attached = false;
    try {
      this.git('worktree', 'add', '--quiet', '--detach', path, hash);
      attached = true;
      return run(path);
    } finally {
      if (attached) this.git('worktree', 'remove', '--force', path);
      rmSync(path, { recursive: true, force: true });
    }
  }
}
