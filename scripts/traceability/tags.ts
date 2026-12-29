// Adapted from the Ink repository (Apache-2.0, OpenGxP Initiative): scripts/traceability/tags.ts at commit 958f36c.
import { glob, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findTests } from '../../packages/trace/src/syntax.ts';

/**
 * Requirement tags on tests. Convention: a `// @req ID [ID ...]` comment in the comment block directly above each
 * `test(` call. Several `@req` lines in one block add up.
 */
export type TaggedTest = { file: string; line: number; title: string; tags: string[]; skip: boolean };

const TAG_LINE = /^\s*\/\/\s*@req\s+(.+)$/;

/** Match the suites in package.json, including newly added workspaces. */
export async function testFiles(root: string) {
  const files: string[] = [];
  for await (const path of glob(['packages/*/test/*.test.ts', 'tests/*.test.ts'], { cwd: root })) files.push(path);
  return files.sort();
}

export async function scanTests(root: string): Promise<TaggedTest[]> {
  const tests: TaggedTest[] = [];
  for (const file of await testFiles(root)) tests.push(...scanSource(file, await readFile(join(root, file), 'utf8')));
  return tests;
}

/** Every top-level or looped `test(` call with its title and the tags in the comment block above it. */
export function scanSource(file: string, source: string): TaggedTest[] {
  const lines = source.split('\n');
  const { tests, errors } = findTests(file, source);
  if (errors.length) throw Error(`${file}: ${errors.join('\n')}`);
  return tests.map(({ line, name: title, skip }) => ({ file, line, title, skip, tags: tagsAbove(lines, line - 1) }));
}

function tagsAbove(lines: string[], index: number) {
  const tags: string[] = [];
  for (let i = index - 1; i >= 0 && /^\s*\/\//.test(lines[i]); i--) {
    const match = TAG_LINE.exec(lines[i]);
    if (match) tags.unshift(...match[1].trim().split(/[\s,]+/));
  }
  return tags;
}
