import { z } from 'zod';
import { canonicalDigest } from '@opengxp/kit';
import { changeClass, digest, reqId, isoDateTime, fourStateOutcome } from '@opengxp/jig-schema';

const gitId = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/);
const paths = z.array(z.string().min(1)).max(500);
export const scopeSchema = z.strictObject({
  changeClass,
  reason: z.string().trim().min(1).max(4000),
  files: paths.min(1),
  documents: paths.default([]),
});

export const changeSchema = z.strictObject({
  schema: z.literal('jig.change/v1'),
  requirement: reqId,
  version: z.number().int().positive(),
  scope: scopeSchema,
  base: gitId,
  baseTree: gitId,
  registry: digest,
  process: digest,
  environment: digest,
  unit: z.string().min(1),
  unitDigest: digest,
  acceptance: digest,
  baseline: z.strictObject({ result: fourStateOutcome, finishedAt: isoDateTime, receipt: digest }),
});
export type Change = z.infer<typeof changeSchema>;

export function changeBlock(message: string): never {
  throw Object.assign(Error(message), { code: 'CHANGE_BLOCKED' });
}

export function checkScope(scope: Change['scope'], protectedPaths: string[], changed?: string[]) {
  for (const files of [scope.files, scope.documents]) {
    if (new Set(files).size !== files.length) changeBlock('Duplicate scope path');
    for (const file of files)
      if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(file) || file.split('/').some(s => ['.', '..', '.git'].includes(s)))
        changeBlock('Expected exact repository-relative file paths');
  }
  if (protectedPaths.length) changeBlock('Scope includes protected files: ' + protectedPaths.join(', '));
  if (!changed) return;
  if (!changed.length) changeBlock('No candidate changes');
  const outside = changed.filter(path => !scope.files.includes(path));
  if (outside.length) changeBlock('Outside declared file scope: ' + outside.join(', '));
}

export function checkOpening(change: Change, expected: Omit<Change, 'schema' | 'baseline' | 'scope'>) {
  const { schema, baseline, scope, ...context } = changeSchema.parse(change);
  if (baseline.result !== 'pass') changeBlock('Change baseline did not pass');
  if (canonicalDigest(context) !== canonicalDigest(expected)) changeBlock('Change context no longer matches');
}
