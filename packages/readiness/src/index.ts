import { Repository } from '@opengxp/jig-harness';
import { readinessSchema, requirementSchema, type ReadinessReport } from '@opengxp/jig-schema';
import { mkdirSync, writeFileSync, lstatSync, existsSync } from 'node:fs';
import { join } from 'node:path';
export function readiness(root: string, offline: boolean): ReadinessReport {
  const repo = new Repository(root),
    head = repo.resolve('HEAD');
  const checks: ReadinessReport['checks'] = [];
  const files = repo.files(head, '.');
  const read = (file: string) => (files.includes(file) ? repo.read(head, file) : '');
  function check(id: string, title: string, ok: boolean | null, detail: string) {
    checks.push({
      id,
      title,
      status: ok === null ? 'not-run' : ok ? 'pass' : 'fail',
      detail: ok ? 'Observed in ' + head : detail,
    });
  }
  const instructions = read('AGENTS.md');
  check(
    'R-01',
    'Contributor guidance',
    instructions.length < 24000 &&
      ['glossary', 'test', 'protected', 'forbidden'].every(s => instructions.toLowerCase().includes(s)) &&
      /^.*AGENTS\.md.*$/.test(read('CLAUDE.md').trim()),
    'Document test commands, protected paths, glossary and forbidden actions. Link CLAUDE.md to AGENTS.md.',
  );
  check(
    'R-02',
    'Glossary',
    files.some(f => /glossary\.md$/i.test(f)) ? null : false,
    'Provide a glossary and check terminology independently.',
  );
  const reqs = files.filter(f => /^\.jig\/requirements\/REQ-\d+\/v\d+\.json$/.test(f));
  check(
    'R-03',
    'Requirement schemas',
    reqs.length > 0 &&
      reqs.every(f => {
        try {
          return requirementSchema.safeParse(JSON.parse(read(f))).success;
        } catch {
          return false;
        }
      }),
    'Add versioned requirement JSON and correct schema errors.',
  );
  check('R-04', 'Protected paths', null, 'Confirm host rules for acceptance, CI and registry changes.');
  check('R-05', 'Protected branches and tags', null, 'Check host signature rules, force pushes and tag protection.');
  check('R-06', 'Isolated build', null, 'Build and test inside the pinned runner.');
  check('R-07', 'Full stack', null, 'Run the isolated smoke test.');
  check('R-08', 'Test reporting', null, 'Collect a JUnit report from the actual runner.');
  const dockerfiles = files.filter(f => /(^|\/)Dockerfile$/.test(f));
  const images = dockerfiles.flatMap(f =>
    read(f)
      .split('\n')
      .filter(l => /^FROM /i.test(l)),
  );
  check(
    'R-09',
    'Lock and image pins',
    files.includes('package-lock.json') &&
      images.length > 0 &&
      images.every(l => /@sha256:[a-f0-9]{64}(?:\s|$)/.test(l)),
    'Commit a package lock and pin build images by digest.',
  );
  check('R-10', 'History scan', null, 'Retain a secret scan covering the history.');
  check('R-11', 'Dependency inventory', null, 'Generate and inspect an SBOM.');
  check(
    'R-12',
    'Code map',
    read('docs/code-map.md').trim() ? true : null,
    'Provide docs/code-map.md or measure the model context budget.',
  );
  check('R-13', 'Mutation baseline', null, 'Calibrate and record the clean baseline score.');
  const adrs = files.filter(f => /^docs\/decisions\/.+\.md$/.test(f));
  check(
    'R-14',
    'Architecture decisions',
    adrs.length > 0 && adrs.every(f => /status/i.test(read(f)) && /\d{4}-\d{2}-\d{2}/.test(read(f))),
    'Record status and date for every decision.',
  );
  const recordedAt = new Date().toISOString();
  return readinessSchema.parse({
    schema: 'jig.readiness/v1',
    date: recordedAt.slice(0, 10),
    recordedAt,
    offline,
    checks,
  });
}
export function saveReadiness(root: string, report: ReadinessReport) {
  const dir = join(root, '.jig', 'readiness');
  for (const folder of [join(root, '.jig'), dir]) {
    if (!existsSync(folder)) mkdirSync(folder, { mode: 0o700 });
    if (!lstatSync(folder).isDirectory()) throw new Error('Expected regular readiness directory');
  }
  const path = join(dir, report.date + '.json');
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return path;
}
