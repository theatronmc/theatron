import ts from "typescript";
import type { SourceFileEntry } from "./types.ts";

const DIRECTIVE = /eslint-|@ts-/;
const LICENSE_HEADER = /licen[sc]e|copyright|SPDX-License-Identifier/i;
const BLANK_LINE = /\n[^\S\n]*\n/;

function isJsDocNode(node: ts.Node): boolean {
  return (
    node.kind >= ts.SyntaxKind.FirstJSDocNode &&
    node.kind <= ts.SyntaxKind.LastJSDocNode
  );
}

function collectCommentRanges(source: ts.SourceFile): ts.CommentRange[] {
  const text = source.text;
  const found = new Map<number, ts.CommentRange>();
  const visit = (node: ts.Node): void => {
    if (isJsDocNode(node) || node.kind === ts.SyntaxKind.JsxText) return;
    const children = node.getChildren(source);
    if (children.length > 0) {
      children.forEach(visit);
      return;
    }
    const ranges = [
      ...(ts.getLeadingCommentRanges(text, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(text, node.pos) ?? []),
    ];
    for (const range of ranges) found.set(range.pos, range);
  };
  visit(source);
  return [...found.values()].sort((a, b) => a.pos - b.pos);
}

function lineSpan(source: ts.SourceFile, range: ts.CommentRange): number {
  const start = source.getLineAndCharacterOfPosition(range.pos).line;
  const end = source.getLineAndCharacterOfPosition(range.end).line;
  return end - start + 1;
}

function leadingCommentBlock(
  source: ts.SourceFile,
  ranges: ts.CommentRange[],
): ts.CommentRange[] {
  const first = ranges[0];
  if (first === undefined || source.text.slice(0, first.pos).trim() !== "")
    return [];
  const block = [first];
  for (const range of ranges.slice(1)) {
    const previous = block[block.length - 1];
    if (
      previous === undefined ||
      BLANK_LINE.test(source.text.slice(previous.end, range.pos))
    )
      break;
    block.push(range);
  }
  return block;
}

function licenseHeader(
  source: ts.SourceFile,
  ranges: ts.CommentRange[],
): Set<ts.CommentRange> {
  const block = leadingCommentBlock(source, ranges);
  const isLicense = block.some((range) =>
    LICENSE_HEADER.test(source.text.slice(range.pos, range.end)),
  );
  return new Set(isLicense ? block : []);
}

export function countCommentLines(entry: SourceFileEntry): number {
  const { source } = entry;
  const ranges = collectCommentRanges(source);
  const header = licenseHeader(source, ranges);
  return ranges
    .filter(
      (range) =>
        !header.has(range) &&
        !DIRECTIVE.test(source.text.slice(range.pos, range.end)),
    )
    .reduce((total, range) => total + lineSpan(source, range), 0);
}
