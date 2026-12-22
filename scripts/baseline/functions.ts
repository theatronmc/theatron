import { relative } from "node:path";
import ts from "typescript";
import type {
  FunctionMeasure,
  FunctionReport,
  SourceFileEntry,
} from "./types.ts";

export const TOP_COUNT = 10;
const LONG_FUNCTION_LINES = 300;
const NOTICEABLE_FUNCTION_LINES = 150;

type FunctionNode =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration
  | ts.GetAccessorDeclaration
  | ts.SetAccessorDeclaration;

function isFunctionWithBody(node: ts.Node): node is FunctionNode {
  const isFunction =
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node);
  return isFunction && node.body !== undefined;
}

function nameOf(node: FunctionNode): string {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if ("name" in node && node.name !== undefined) return node.name.getText();
  const parent = node.parent;
  const owner =
    ts.isVariableDeclaration(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isPropertyDeclaration(parent);
  return owner ? parent.name.getText() : "(anonymous)";
}

function measureFile(entry: SourceFileEntry, root: string): FunctionMeasure[] {
  const { source } = entry;
  const measures: FunctionMeasure[] = [];
  const visit = (node: ts.Node): void => {
    if (isFunctionWithBody(node)) {
      const start = source.getLineAndCharacterOfPosition(
        node.getStart(source),
      ).line;
      const end = source.getLineAndCharacterOfPosition(node.getEnd()).line;
      measures.push({
        file: relative(root, entry.absolutePath),
        line: start + 1,
        name: nameOf(node),
        lines: end - start + 1,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return measures;
}

export function measureFunctions(
  files: SourceFileEntry[],
  root: string,
): FunctionReport {
  const all = files.flatMap((entry) => measureFile(entry, root));
  return {
    over300: all.filter((measure) => measure.lines > LONG_FUNCTION_LINES)
      .length,
    over150: all.filter((measure) => measure.lines > NOTICEABLE_FUNCTION_LINES)
      .length,
    top: all
      .sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file))
      .slice(0, TOP_COUNT),
  };
}
