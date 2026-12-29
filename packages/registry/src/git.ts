import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { RegistryError, validateRepoPath } from './model.ts';

export class RegistryGit {
  readonly #cwd: string;
  readonly #allowedSigners: string;

  constructor(repository: string, allowedSignersFile: string) {
    this.#cwd = resolve(repository);
    this.#allowedSigners = resolve(this.#cwd, allowedSignersFile);
  }

  resolveCommit(ref: string) {
    return this.text(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
  }

  paths(commit: string, root: string): string[] {
    return this.text(['ls-tree', '-r', '-z', '--name-only', commit, '--', root]).split('\0').filter(Boolean);
  }

  read(commit: string, file: string): Buffer | undefined {
    validateRepoPath(file);
    const entry = this.text(['ls-tree', '-z', commit, '--', file]);
    if (!entry) return undefined;
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry);
    if (!match) throw new RegistryError('INVALID_REGISTRY', `Registry path is not a regular Git blob: ${file}`);
    return this.run(['cat-file', 'blob', match[1]]);
  }

  fileHistory(commit: string, file: string) {
    const args = ['log', '--full-history', '--no-renames', '--format=%H', commit, '--', file];
    return {
      changes: this.text(args).split('\n').filter(Boolean),
      origins: this.text([...args.slice(0, 3), '--diff-filter=A', ...args.slice(3)])
        .split('\n')
        .filter(Boolean),
    };
  }

  signedTag(tag: string, commit: string): { target: string; metadata: unknown } {
    const object = this.optionalText(['show-ref', '--verify', '--hash', `refs/tags/${tag}`]);
    if (!object) throw new Error(`Missing signed tag ${tag}`);
    const value = this.run(['cat-file', 'tag', object]).toString('utf8');
    const match =
      /^object ([a-f0-9]+)\ntype commit\ntag ([^\n]+)\ntagger [^\n]+\n\n([^\n]+)\n-----BEGIN SSH SIGNATURE-----\n/.exec(
        value,
      );
    if (match?.[2] !== tag) throw new Error(`Invalid annotated SSH tag ${tag}`);
    this.run(['verify-tag', object]);
    this.run(['merge-base', '--is-ancestor', match[1], commit]);
    this.requireSignedCommit(match[1]);
    return { target: match[1], metadata: JSON.parse(match[3]) };
  }

  requireSignedCommit(commit: string) {
    const object = this.run(['cat-file', 'commit', commit]).toString('utf8').split('\n\n')[0];
    if (!/^gpgsig(?:-sha256)? -----BEGIN SSH SIGNATURE-----$/m.test(object))
      throw new Error(`Registry commit ${commit} has no SSH signature`);
    this.run(['verify-commit', commit]);
  }

  hasTag(tag: string): boolean {
    return this.optionalText(['show-ref', '--verify', '--hash', `refs/tags/${tag}`]) !== undefined;
  }

  writeTag(tag: string, commit: string, metadata: string, signingKey: string) {
    this.run(['tag', '-s', '-u', resolve(this.#cwd, signingKey), '-m', metadata, tag, commit]);
  }

  withWriteLock<T>(write: () => T): T {
    const lock = join(this.text(['rev-parse', '--path-format=absolute', '--git-common-dir']), 'jig-registry.lock');
    try {
      mkdirSync(lock);
    } catch (cause) {
      throw new RegistryError('INVALID_REGISTRY', 'Unable to acquire the registry write lock', { cause });
    }
    try {
      return write();
    } finally {
      rmdirSync(lock);
    }
  }

  commit(message: string, updates: ReadonlyMap<string, Uint8Array>, signingKey: string): string {
    if (updates.size === 0) return this.resolveCommit('HEAD');
    const root = this.text(['rev-parse', '--show-toplevel']);
    const paths = [...updates.keys()];
    if (this.text(['status', '--porcelain', '-z', '--untracked-files=all', '--ignored', '--', ...paths]))
      throw new RegistryError('INVALID_REGISTRY', 'Registry write paths must start clean');
    const originals = new Map<string, Buffer | undefined>();
    try {
      for (const [file, bytes] of updates) {
        const path = safeWorkPath(root, file);
        const previous = lstatIfPresent(path);
        if (previous && !previous.isFile()) throw new Error(`Expected a regular file: ${file}`);
        originals.set(path, previous ? readFileSync(path) : undefined);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, bytes, { flag: previous ? 'w' : 'wx' });
      }

      this.run(['add', '--intent-to-add', '--', ...paths]);
      this.run(['commit', '--only', `-S${resolve(this.#cwd, signingKey)}`, '-m', message, '--', ...paths]);
      return this.resolveCommit('HEAD');
    } catch (cause) {
      for (const [path, original] of originals) {
        if (original) writeFileSync(path, original);
        else rmSync(path, { force: true });
      }
      this.run(['reset', '--quiet', 'HEAD', '--', ...paths]);
      throw new RegistryError('INVALID_REGISTRY', `Could not commit registry update: ${message}`, { cause });
    }
  }

  private text(args: string[]): string {
    return this.run(args).toString('utf8').trim();
  }

  private optionalText(args: string[]): string | undefined {
    const command = this.spawn(args);
    if (command.status === 1 || command.status === 128) return undefined;
    return this.output(command, args).toString('utf8').trim();
  }

  private run(args: string[]): Buffer {
    return this.output(this.spawn(args), args);
  }

  private output(command: ReturnType<RegistryGit['spawn']>, args: string[]): Buffer {
    if (command.error)
      throw new RegistryError('GIT_UNAVAILABLE', `Git could not run ${args[0]}`, { cause: command.error });
    if (command.status !== 0)
      throw new RegistryError('INVALID_REGISTRY', `git ${args[0]} failed: ${command.stderr.toString('utf8').trim()}`);
    return command.stdout;
  }

  private spawn(args: string[]) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    return spawnSync(
      'git',
      [
        '--literal-pathspecs',
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'gpg.format=ssh',
        '-c',
        'gpg.minTrustLevel=fully',
        '-c',
        'gpg.ssh.program=ssh-keygen',
        '-c',
        'gpg.ssh.revocationFile=',
        '-c',
        `gpg.ssh.allowedSignersFile=${this.#allowedSigners}`,
        ...args,
      ],
      {
        cwd: this.#cwd,
        env: {
          ...env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_ALLOW_PROTOCOL: '',
          GIT_NO_LAZY_FETCH: '1',
          GIT_NO_REPLACE_OBJECTS: '1',
          GIT_TERMINAL_PROMPT: '0',
        },
        maxBuffer: 16 * 1024 * 1024,
      },
    );
  }
}

function safeWorkPath(root: string, file: string) {
  validateRepoPath(file);
  const path = join(root, file);
  let ancestor = dirname(path);
  while (relative(root, ancestor)) {
    const entry = lstatIfPresent(ancestor);
    if (entry && !entry.isDirectory())
      throw new Error(`Registry parent directory is not a real directory: ${ancestor}`);
    ancestor = dirname(ancestor);
  }
  return path;
}

function lstatIfPresent(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
