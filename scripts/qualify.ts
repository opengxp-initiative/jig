import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { qualify, type Report } from '../apps/cli/src/qualification/index.ts';

const out = join(tmpdir(), 'jig-qualification-' + randomUUID());
console.log('Retained local qualification results in ' + out);
const result = await qualify(out, false, true);
const report: Report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
for (const row of report.results!)
  console.log(row.name + ' · ' + row.checks + ' · Ink ' + row.verification.result + ' · release ' + row.release);
console.log('Wrong root, wrong commit and modified bytes refused.');
console.log('Retain separately · ' + result.root + ' · ' + result.digest);
