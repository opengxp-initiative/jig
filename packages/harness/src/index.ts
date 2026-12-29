import { execute, runtime, stagingDirectory } from './runner.ts';
import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

import { canonicalDigest, digestOf } from '@opengxp/kit';
import { Repository } from './git.ts';
import { mutants } from './mutation.ts';
import type { Change } from './change.ts';
export { Repository };
export { fixtureEnvironment, runtime } from './runner.ts';
export { changeBlock, changeSchema, checkOpening, checkScope, scopeSchema, type Change } from './change.ts';

type Outcome = 'pass' | 'fail' | 'unavailable' | 'not-run';
type Test = { name: string; skipped: boolean; outcome: 'assertion' | 'pass' | 'error'; message?: string };
export type Receipt = {
  id: string;
  commit: string;
  tree: string;
  argv: string[];
  startedAt: string;
  finishedAt: string;
  result: Outcome;
  exitCode: number;
  tests: Test[];
  stdout: string;
  stderr: string;
  testDigest: string;
};
export type Run = ReturnType<typeof assess>;

export function observations(tests: Test[], status: number): Outcome {
  if (!tests.length || tests.some(t => t.skipped || !['pass', 'assertion'].includes(t.outcome))) return 'unavailable';
  if (status === 0 && tests.every(t => t.outcome === 'pass')) return 'pass';
  if (status === 1 && tests.some(t => t.outcome === 'assertion')) return 'fail';
  return 'unavailable';
}
export function protectedFiles(changed: string[], unit: string) {
  return changed.filter(
    p =>
      /^(acceptance|\.jig|\.github|\.claude|\.agents)(\/|$)/.test(p) ||
      /(^|\/)(AGENTS\.md|CLAUDE\.md|CODEOWNERS|\.gitattributes|\.gitmodules)$/.test(p) ||
      p === unit,
  );
}
export function runTest(
  repo: Repository,
  commit: string,
  file: string,
  id: string,
  mutation?: { path: string; source: string },
  container = false,
): Receipt {
  const tree = repo.tree(commit);
  return repo.worktree(
    commit,
    cwd => {
      const testPath = join(cwd, file);
      if (!lstatSync(testPath).isFile()) throw new Error('Expected regular test file');
      const testDigest = digestOf(readFileSync(testPath));
      if (mutation) writeFileSync(join(cwd, mutation.path), mutation.source);
      const argv = ['node', '--test', '--test-reporter=<jig>/reporter.mjs', file];
      const startedAt = new Date().toISOString();
      const child = execute(cwd, file, container);
      const stdout = child.stdout ?? '',
        stderr = child.stderr ?? child.error?.message ?? '';
      let tests: Test[] = [];
      try {
        const parsed = JSON.parse(stdout);
        if (Array.isArray(parsed)) tests = parsed;
      } catch {
        /* missing or partial report */
      }
      let result: Outcome = child.error ? 'unavailable' : observations(tests, child.status ?? -1);
      if (digestOf(readFileSync(testPath)) !== testDigest) result = 'unavailable';
      return {
        id,
        commit,
        tree,
        argv,
        startedAt,
        finishedAt: new Date().toISOString(),
        result,
        tests,
        stdout,
        stderr,
        exitCode: child.status ?? -1,
        testDigest,
      };
    },
    container ? stagingDirectory() : undefined,
  );
}

export function frozenTests(repo: Repository, base: string, unit: string) {
  const files = repo.files(base, 'acceptance').filter(p => p.endsWith('.test.ts'));
  for (const path of [unit, ...files]) {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*\.test\.ts$/.test(path) || path.includes('..'))
      throw new Error('Invalid test path');
  }
  const unitDigest = digestOf(repo.read(base, unit));
  const sources = files.map(path => ({ path, source: repo.read(base, path) }));
  return { unitDigest, sources, files };
}

export function changedFiles(repo: Repository, base: string, head: string) {
  repo.git('merge-base', '--is-ancestor', base, head);
  return repo.git('diff', '--no-renames', '--name-only', '-z', base, head, '--').split('\0').filter(Boolean);
}

export function assess(
  repo: Repository,
  baseRef: string,
  headRef: string,
  unit: string,
  container = false,
  change?: Change,
) {
  const base = repo.resolve(baseRef),
    head = repo.resolve(headRef);
  const changed = changedFiles(repo, base, head);
  const protectedChanges = protectedFiles(changed, unit);
  const mutationPlan: string[] = [];
  const { unitDigest, sources, files } = frozenTests(repo, base, unit);
  const receipts: Receipt[] = [];
  const mutationRuns: { path: string; line: number; operator: string; receipt: Receipt }[] = [];
  const pairs: { path: string; red: Receipt; green: Receipt }[] = [];
  if (!protectedChanges.length && files.length) {
    receipts.push(
      runTest(repo, base, unit, 'baseline', undefined, container),
      runTest(repo, head, unit, 'unit', undefined, container),
    );
    for (const file of files) {
      const red = runTest(repo, base, file, 'red:' + file, undefined, container),
        green = runTest(repo, head, file, 'green:' + file, undefined, container);
      pairs.push({ path: file, red, green });
      receipts.push(red, green);
    }
    if (pairs.every(p => p.green.result === 'pass')) {
      for (const m of mutants(repo, base, head, changed)) {
        mutationPlan.push('mutation:' + m.path + ':' + m.line + ':' + m.operator);
        for (const file of files) {
          const receipt = runTest(
            repo,
            head,
            file,
            'mutation:' + m.path + ':' + m.line + ':' + m.operator,
            m,
            container,
          );
          mutationRuns.push({ path: m.path, line: m.line, operator: m.operator, receipt });
          receipts.push(receipt);
          if (receipt.result !== 'pass') break;
        }
      }
    }
  }
  const outcomes = new Map(mutationRuns.map(x => [x.receipt.id, x.receipt.result]));
  const mutationScore =
    outcomes.size && ![...outcomes.values()].includes('unavailable')
      ? [...outcomes.values()].filter(r => r === 'fail').length / outcomes.size
      : null;
  const subject = {
    ...(change ? { change } : {}),
    base,
    baseTree: repo.tree(base),
    environment: runtime(container),
    head,
    tree: repo.tree(head),
    acceptance: canonicalDigest(sources),
    unit,
    unitDigest,
  };
  return { subject, changed, protectedChanges, sources, pairs, receipts, mutationPlan, mutationRuns, mutationScore };
}
