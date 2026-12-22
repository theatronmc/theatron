import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import type { Area, SourceFileEntry } from "./types.ts";

const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  ".next",
  "build",
  "coverage",
  "generated",
  ".gradle",
  ".kotlin",
]);
const GENERATED_MARKER = /@generated|DO NOT EDIT/;

function isSourceName(name: string): boolean {
  if (name.endsWith(".d.ts") || name.includes(".generated.")) return false;
  return name.endsWith(".ts") || name.endsWith(".tsx");
}

function listSourcePaths(dir: string): string[] {
  const paths: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (
        SKIPPED_DIRECTORIES.has(entry.name) ||
        entry.name.startsWith(".local")
      )
        continue;
      paths.push(...listSourcePaths(join(dir, entry.name)));
    } else if (entry.isFile() && isSourceName(entry.name)) {
      paths.push(join(dir, entry.name));
    }
  }
  return paths;
}

function parse(absolutePath: string, text: string): ts.SourceFile {
  const kind = absolutePath.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  return ts.createSourceFile(
    absolutePath,
    text,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
}

function isGenerated(text: string): boolean {
  return GENERATED_MARKER.test(text.split("\n").slice(0, 3).join("\n"));
}

export function loadAreaFiles(area: Area): SourceFileEntry[] {
  if (!existsSync(area.dir)) return [];
  const entries: SourceFileEntry[] = [];
  for (const absolutePath of listSourcePaths(area.dir).sort()) {
    const text = readFileSync(absolutePath, "utf8");
    if (isGenerated(text)) continue;
    entries.push({ absolutePath, source: parse(absolutePath, text) });
  }
  return entries;
}
