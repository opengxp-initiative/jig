import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureEnvironment, Repository } from '@opengxp/jig-harness';
import {
  requirementRecords,
  syntheticRegistrySigner,
  testCaseApproval,
} from '../../../../packages/registry/test/fixtures.ts';
import { sampleRepository, collect, exportLocal } from '../demo.ts';

const trim = { name: 'Trim and count', expression: 'reason.trim().length > 0' };
const spaces = { name: 'Remove spaces', expression: "reason.replaceAll(' ', '').length > 0" };
export const trials = [
  { id: 'original-trim', clarified: false, ...trim },
  { id: 'original-spaces', clarified: false, ...spaces },
  { id: 'clarified-trim', clarified: true, ...trim },
  { id: 'clarified-spaces', clarified: true, ...spaces },
  { id: 'clarified-alternative', clarified: true, name: 'Compare with empty', expression: "reason.trim() !== ''" },
  { id: 'clarified-pattern', clarified: true, name: 'Find a nonblank', expression: '/\\S/.test(reason)' },
];
type Sample = ReturnType<typeof sampleRepository>;

// A separate fixture in a disposable registry. The original case stays byte-identical.
function clarify({ repo, registry }: Sample, gitSigningKey: string) {
  const qa = syntheticRegistrySigner('qa'),
    owner = syntheticRegistrySigner('owner');
  const file = 'acceptance/tab.test.ts';
  copyFileSync(new URL('../../../../fixtures/challenge/tab.test.ts', import.meta.url), join(repo.root, file));
  repo.git('add', '--', file);
  repo.git('commit', '-m', 'Freeze synthetic boundary case');
  const requirement = registry.createRequirement(
    {
      title: 'Tab-only reason',
      items: ['An approved record rejects an edit justified by one horizontal tab.'],
      tier: 2,
      tierRationale: 'Protects the change history.',
      mode: 'controlled',
      links: { clauses: ['Synthetic change-control procedure'] },
    },
    { gitSigningKey, counterSigner: qa },
  );
  registry.approveRequirement(requirement.id, 1, {
    gitSigningKey,
    records: requirementRecords(requirement, owner, qa),
  });
  const tc = registry.createTestCase(
    requirement.id,
    {
      file,
      verifies: [requirement.items[0].id],
      kind: 'negative',
      preconditions: ['An approved record exists.'],
      expected: 'Reject a single horizontal tab.',
    },
    { gitSigningKey },
  );
  registry.approveTestCase(tc.id, 1, { gitSigningKey, records: [testCaseApproval(tc, qa)] });
  return repo.resolve('HEAD');
}

export async function runTrials(out: string) {
  const work = mkdtempSync(join(tmpdir(), 'jig-challenge-'));
  try {
    const sample = sampleRepository(work, 'broken');
    // Both baselines and the deciding example are fixed before any candidate is tried.
    const clarified = clarify(sample, join(work, 'registry-key'));
    const probes: boolean[] = [];
    for (const trial of trials) {
      const base = trial.clarified ? clarified : sample.base;
      const assessment = sample.repo.worktree(base, path => {
        const repo = new Repository(path);
        writeFileSync(
          join(path, 'record.ts'),
          'export function canEdit(reason: string) {\n  return ' + trial.expression + ';\n}\n',
        );
        repo.git('commit', '-m', trial.id, '--', 'record.ts');
        // Diagnostic only. Only installed examples run here, never a submitted file.
        const answer = execFileSync(
          process.execPath,
          ['--input-type=module', '-e', "import {canEdit} from './record.ts'; console.log(canEdit('\\t'))"],
          { cwd: path, encoding: 'utf8', timeout: 10000, env: fixtureEnvironment(path) },
        );
        probes.push(JSON.parse(answer));
        return collect({ ...sample, repo, base, head: repo.resolve('HEAD') });
      });
      const { verification } = await exportLocal(assessment, join(out, trial.id));
      if (verification.status === 3) throw Object.assign(Error(verification.reason), { code: 'ENOENT' });
    }
    return probes;
  } finally {
    rmSync(work, { force: true, recursive: true });
  }
}
