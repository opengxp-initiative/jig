import type { KeyObject } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { canonicalDigest, canonicalJson } from '@opengxp/kit';
import { verifyProcess } from '@opengxp/jig-process';
import type { GitRegistry } from '@opengxp/jig-registry';
import { digest, reqId } from '@opengxp/jig-schema';
import { scanTrace } from '@opengxp/jig-trace';
import {
  assess,
  changedFiles,
  changeBlock,
  changeSchema,
  checkOpening,
  checkScope,
  frozenTests,
  observations,
  protectedFiles,
  runTest,
  runtime,
  scopeSchema,
  type Change,
  type Repository,
} from '@opengxp/jig-harness';

type Baseline = { repo: Repository; registry: GitRegistry; base: string; qa: KeyObject; pin: string };

export function startChange(
  input: Baseline,
  unit: string,
  container: boolean,
  requirement: string,
  proposal: unknown,
  out: string,
) {
  const { repo, base } = input;
  const scope = scopeSchema.parse(proposal);
  const verified = baseline(input);
  const expected = openingContext(input, verified, unit, container, reqId.parse(requirement), scope);
  const receipt = runTest(repo, base, unit, 'baseline', undefined, container);
  const change = changeSchema.parse({
    schema: 'jig.change/v1',
    ...expected,
    scope,
    baseline: { result: receipt.result, finishedAt: receipt.finishedAt, receipt: canonicalDigest(receipt) },
  });
  writeFileSync(out, canonicalJson({ change, receipt }) + '\n', { flag: 'wx', mode: 0o600 });
  return { id: canonicalDigest(change), change, out, release: 'blocked' };
}

export function readChange(file: string, expected: string) {
  const { change: raw, receipt } = JSON.parse(readFileSync(file, 'utf8'));
  const change = changeSchema.parse(raw);
  if (canonicalDigest(change) !== digest.parse(expected)) changeBlock('Change digest mismatch');
  if (change.baseline.result !== 'pass') changeBlock('Change baseline did not pass');
  if (
    !receipt ||
    canonicalDigest(receipt) !== change.baseline.receipt ||
    receipt.id !== 'baseline' ||
    receipt.commit !== change.base ||
    receipt.tree !== change.baseTree ||
    receipt.testDigest !== change.unitDigest ||
    receipt.finishedAt !== change.baseline.finishedAt ||
    receipt.result !== change.baseline.result ||
    !(Date.parse(receipt.startedAt) <= Date.parse(receipt.finishedAt)) ||
    canonicalJson(receipt.argv) !==
      canonicalJson(['node', '--test', '--test-reporter=<jig>/reporter.mjs', change.unit]) ||
    observations(receipt.tests, receipt.exitCode) !== 'pass' ||
    canonicalJson(JSON.parse(receipt.stdout)) !== canonicalJson(receipt.tests)
  )
    changeBlock('Invalid opening baseline receipt');
  return change;
}

export function collect(input: Baseline & { head: string }, unit = 'unit.test.ts', container = false, change?: Change) {
  const { repo, base, head } = input;
  const verified = baseline(input);
  const { registry, process, processSeal } = verified;
  if (change) {
    checkOpening(change, openingContext(input, verified, unit, container, change.requirement, change.scope));
    checkScope(change.scope, protectedFiles(change.scope.files, unit), changedFiles(repo, base, head));
  }
  cleanDelivery(repo, head);
  const run = assess(repo, base, head, unit, container, change);
  const trace = scanTrace({ files: run.sources, ...registry });
  const requirements = registry.requirements.map(e => e.requirement);
  const tier = Math.max(1, ...requirements.map(r => r.tier)) as 1 | 2 | 3;
  const delivered = cleanDelivery(repo, head);
  return { run, processSeal, process, trace, requirements, registry, tier, delivered };
}

function baseline({ repo, registry, base, qa, pin }: Baseline) {
  const processSeal = JSON.parse(repo.read(base, '.jig/process.json.dsse'));
  const process = verifyProcess(JSON.parse(repo.read(base, '.jig/process.json')), processSeal, qa, pin);
  const requirements = registry.listRequirements(base);
  const cases = registry.listTestCases(base);
  return { process, processSeal, registry: { requirements, cases } };
}

function openingContext(
  { repo, base, pin }: Baseline,
  { registry, process }: ReturnType<typeof baseline>,
  unit: string,
  container: boolean,
  requirement: string,
  scope: Change['scope'],
) {
  checkScope(scope, protectedFiles(scope.files, unit));
  if (!process.changeClasses.includes(scope.changeClass)) changeBlock('Change class unavailable under this process');
  const entry = registry.requirements.find(e => e.requirement.id === requirement);
  if (!entry?.approved) changeBlock('Unknown or unapproved requirement ' + requirement);
  const { unitDigest, sources } = frozenTests(repo, base, unit);
  const trace = scanTrace({ files: sources, ...registry });
  const row = trace.requirements.find(r => r.id === requirement);
  if (trace.result !== 'pass' || !row || row.items.some(item => !item.tests.length))
    changeBlock('Unapproved or incomplete acceptance coverage for ' + requirement);
  return {
    requirement,
    version: entry.requirement.version,
    base,
    baseTree: repo.tree(base),
    process: pin,
    registry: canonicalDigest(registry),
    environment: canonicalDigest(runtime(container)),
    unit,
    unitDigest,
    acceptance: canonicalDigest(sources),
  };
}

function cleanDelivery(repo: Repository, head: string) {
  if (
    repo.resolve('HEAD') !== head ||
    repo.git('status', '--porcelain', '-z', '--untracked-files=normal', '--ignore-submodules=none')
  )
    changeBlock('Expected a clean checkout at the selected head');
  const tree = repo.git('write-tree').trim();
  if (tree !== repo.tree(head)) changeBlock('Staged tree differs from the selected head');
  return { head, tree };
}
