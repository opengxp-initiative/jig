import ts from 'typescript';
import type { Repository } from './git.ts';

// Only executable comparison/boolean operators on added lines. A zero denominator is never 100%.
const replacements = new Map([
  ['>', '<='],
  ['>=', '<'],
  ['<', '>='],
  ['<=', '>'],
  ['===', '!=='],
  ['!==', '==='],
  ['&&', '||'],
  ['||', '&&'],
]);
export function mutants(repo: Repository, base: string, head: string, paths: string[]) {
  const result: { path: string; line: number; operator: string; source: string }[] = [];
  for (const path of paths.filter(p => p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.startsWith('.jig/'))) {
    if (!repo.files(head, path).includes(path)) continue;
    const source = repo.read(head, path);
    const diff = repo.git('diff', '--no-ext-diff', '--no-textconv', '-U0', base, head, '--', path);
    const ranges = [...diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)].map(([, start, n]) => [
      Number(start),
      Number(n ?? 1),
    ]);
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken,
          from = op.getStart(ast),
          line = ast.getLineAndCharacterOfPosition(from).line + 1;
        const token = op.getText(ast),
          replacement = replacements.get(token);
        if (replacement && ranges.some(([a, n]) => line >= a && line < a + n)) {
          if (result.length >= 32) throw new Error('Mutation budget exceeded. Split this change.');
          result.push({
            path,
            line,
            operator: token + '@' + from,
            source: source.slice(0, from) + replacement + source.slice(op.end),
          });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  return result;
}
