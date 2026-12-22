import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";
import type { ImportReference } from "./types.ts";

function stringLiteralText(node: ts.Node | undefined): string | null {
  return node !== undefined && ts.isStringLiteralLike(node) ? node.text : null;
}

function specifierOf(node: ts.Node): string | null {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return stringLiteralText(node.moduleSpecifier);
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    ts.isExternalModuleReference(node.moduleReference)
  ) {
    return stringLiteralText(node.moduleReference.expression);
  }
  if (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword
  ) {
    return stringLiteralText(node.arguments[0]);
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return stringLiteralText(node.argument.literal);
  }
  return null;
}

export function collectImports(source: ts.SourceFile): ImportReference[] {
  const references: ImportReference[] = [];
  const visit = (node: ts.Node): void => {
    const specifier = specifierOf(node);
    if (specifier !== null) {
      references.push({ specifier });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return references;
}

export function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith("./") || specifier.startsWith("../");
}

export interface AliasMap {
  resolve(specifier: string): string | null;
}

interface AliasRule {
  prefix: string;
  suffix: string;
  wildcard: boolean;
  target: string;
}

function readAliasRules(tsconfigPath: string): AliasRule[] {
  const config = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (config.error !== undefined) return [];
  const host: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: true,
    readDirectory: () => [],
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
  };
  const { options } = ts.parseJsonConfigFileContent(
    config.config,
    host,
    dirname(tsconfigPath),
  );
  const base =
    options.baseUrl ??
    (options["pathsBasePath"] as string | undefined) ??
    dirname(tsconfigPath);
  return Object.entries(options.paths ?? {}).flatMap(([pattern, targets]) => {
    const target = targets[0];
    if (target === undefined) return [];
    const star = pattern.indexOf("*");
    return [
      {
        prefix: star === -1 ? pattern : pattern.slice(0, star),
        suffix: star === -1 ? "" : pattern.slice(star + 1),
        wildcard: star !== -1,
        target: resolve(base, target),
      },
    ];
  });
}

function matchRule(rule: AliasRule, specifier: string): string | null {
  if (!rule.wildcard) return specifier === rule.prefix ? rule.target : null;
  if (!specifier.startsWith(rule.prefix) || !specifier.endsWith(rule.suffix))
    return null;
  if (specifier.length < rule.prefix.length + rule.suffix.length) return null;
  const captured = specifier.slice(
    rule.prefix.length,
    specifier.length - rule.suffix.length,
  );
  return rule.target.replace("*", captured);
}

export function loadAliasMap(tsconfigPath: string): AliasMap {
  const rules = readAliasRules(tsconfigPath).sort(
    (a, b) => b.prefix.length - a.prefix.length,
  );
  return {
    resolve(specifier) {
      for (const rule of rules) {
        const match = matchRule(rule, specifier);
        if (match !== null) return match;
      }
      return null;
    },
  };
}

export function resolveTargetPath(
  fromFile: string,
  specifier: string,
  aliases: AliasMap | null,
): string | null {
  if (isRelativeSpecifier(specifier))
    return resolve(dirname(fromFile), specifier);
  return aliases?.resolve(specifier) ?? null;
}

export function pathInside(dir: string, absolutePath: string): string | null {
  const inside = relative(dir, absolutePath);
  return inside === ".." || inside.startsWith(`..${sep}`) ? null : inside;
}
