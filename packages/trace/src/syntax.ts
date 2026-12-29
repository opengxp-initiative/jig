import ts from 'typescript';

export type SourceTest = {
  line: number;
  name: string;
  skip: boolean;
  tags: { type: 'requirement' | 'case'; id: string }[];
};

const frameworks = new Set(['node:test', '@playwright/test', 'vitest', '@jest/globals', 'mocha', 'bun:test']);
const testNames = new Set(['test', 'it', 'specify']);

export function findTests(path: string, source: string): { tests: SourceTest[]; errors: string[] } {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const { aliases, namespaces } = testImports(file);
  const tests: SourceTest[] = [];
  const diagnostics = (file as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];

  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && isTestCall(node, aliases, namespaces)) {
      const start = node.getStart(file);
      const position = file.getLineAndCharacterOfPosition(start);
      const argument = node.arguments[0];
      tests.push({
        line: position.line + 1,
        skip: disabled(node),
        name:
          argument && ts.isStringLiteralLike(argument) ? argument.text : (argument?.getText(file) ?? '(unnamed test)'),
        tags: testTags(node, file),
      });
    }
    ts.forEachChild(node, visit);
  }

  visit(file);
  return {
    tests,
    errors: diagnostics.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
  };
}

function disabled(call: ts.CallExpression) {
  const callee = call.expression;
  if (ts.isPropertyAccessExpression(callee) && ['skip', 'todo'].includes(callee.name.text)) return true;
  const last = call.arguments.at(-1);
  if (last && (ts.isStringLiteralLike(last) || ts.isObjectLiteralExpression(last))) return true;
  for (const argument of call.arguments.slice(0, 2)) {
    if (!ts.isObjectLiteralExpression(argument)) continue;
    for (const p of argument.properties) {
      if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) continue;
      if (!ts.isIdentifier(p.name) && !ts.isStringLiteral(p.name)) continue;
      if (!['skip', 'todo'].includes(p.name.text)) continue;
      if (ts.isShorthandPropertyAssignment(p) || p.initializer.kind !== ts.SyntaxKind.FalseKeyword) return true;
    }
  }
  return false;
}

function testImports(file: ts.SourceFile) {
  const aliases = new Set(testNames);
  const namespaces = new Set(['Deno']);
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (!frameworks.has(statement.moduleSpecifier.text)) continue;
    const clause = statement.importClause;
    if (clause?.name && statement.moduleSpecifier.text === 'node:test') aliases.add(clause.name.text);
    const binding = clause?.namedBindings;
    if (!binding) continue;
    if (ts.isNamespaceImport(binding)) namespaces.add(binding.name.text);
    if (ts.isNamedImports(binding)) {
      for (const element of binding.elements)
        if (testNames.has((element.propertyName ?? element.name).text)) aliases.add(element.name.text);
    }
  }
  return { aliases, namespaces };
}

function isTestCall(node: ts.CallExpression, aliases: Set<string>, namespaces: Set<string>) {
  const callee = node.expression;
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'each') return false;
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'todo')
    return isTestCallee(callee.expression, aliases, namespaces);
  return node.arguments.length > 0 && isTestCallee(callee, aliases, namespaces);
}

function isTestCallee(expression: ts.Expression, aliases: Set<string>, namespaces: Set<string>): boolean {
  if (ts.isIdentifier(expression)) return aliases.has(expression.text);
  if (ts.isPropertyAccessExpression(expression)) {
    const { expression: owner, name } = expression;
    if (ts.isIdentifier(owner) && namespaces.has(owner.text)) return testNames.has(name.text);
    return (
      ['skip', 'only', 'concurrent', 'serial', 'fails', 'fixme', 'failing'].includes(name.text) &&
      isTestCallee(owner, aliases, namespaces)
    );
  }
  if (ts.isTaggedTemplateExpression(expression)) return isEach(expression.tag, aliases, namespaces);
  if (ts.isCallExpression(expression)) return isEach(expression.expression, aliases, namespaces);
  return false;
}

function isEach(expression: ts.Expression, aliases: Set<string>, namespaces: Set<string>) {
  return (
    ts.isPropertyAccessExpression(expression) &&
    expression.name.text === 'each' &&
    isTestCallee(expression.expression, aliases, namespaces)
  );
}

function testTags(node: ts.CallExpression, file: ts.SourceFile): SourceTest['tags'] {
  const statement = ts.isExpressionStatement(node.parent) ? node.parent : node;
  const before = adjacentComments(file.text, statement.getFullStart(), statement.getStart(file));
  const callback = node.arguments.find(argument => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument));
  const body = callback?.body;
  const opening = body && ts.isBlock(body) ? body.getStart(file) + 1 : undefined;
  const inside = opening === undefined ? [] : leadingBodyComments(file.text, opening);
  return [...before, ...inside].flatMap(comment => {
    return [...comment.matchAll(/@(verifies|case)\b[\t ]*([^\s*]+)?/g)].map(([, tag, id = '']) => ({
      type: tag === 'case' ? 'case' : 'requirement',
      id,
    }));
  });
}

function adjacentComments(source: string, fullStart: number, statementStart: number) {
  const comments: string[] = [];
  const ranges = ts.getLeadingCommentRanges(source, fullStart) ?? [];
  let end = statementStart;
  for (const range of ranges.reverse()) {
    if (/\r?\n[\t ]*\r?\n/.test(source.slice(range.end, end))) break;
    comments.unshift(source.slice(range.pos, range.end));
    end = range.pos;
  }
  return comments;
}

function leadingBodyComments(source: string, opening: number) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source);
  scanner.setTextPos(opening);
  const comments: string[] = [];
  let token = scanner.scan();
  while (
    token === ts.SyntaxKind.WhitespaceTrivia ||
    token === ts.SyntaxKind.NewLineTrivia ||
    token === ts.SyntaxKind.SingleLineCommentTrivia ||
    token === ts.SyntaxKind.MultiLineCommentTrivia
  ) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia)
      comments.push(scanner.getTokenText());
    token = scanner.scan();
  }
  return comments;
}
