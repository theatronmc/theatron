import { join } from "node:path";
import { areasOf, ENGINE_SRC, STUDIO_SRC } from "./areas.ts";
import { countCommentLines } from "./comments.ts";
import { measureEngineGraph } from "./engine-graph.ts";
import { loadAreaFiles } from "./files.ts";
import { countUnformatted } from "./format.ts";
import { measureFunctions } from "./functions.ts";
import { loadAliasMap } from "./imports.ts";
import { countLintViolations } from "./lint-counts.ts";
import { countRelativeImports } from "./relative-imports.ts";
import { measureStudioBoundaries } from "./studio-boundaries.ts";
import { measureTypecheck, TYPECHECK_TARGETS } from "./typecheck.ts";
import type { Area, AreaName, AreaReport, BaselineReport, SourceFileEntry } from "./types.ts";

export interface BaselineOptions {
  root: string;
  skipTypecheck: boolean;
  skipLint: boolean;
}

async function measureArea(root: string, area: Area, files: SourceFileEntry[]): Promise<AreaReport> {
  const relativeImports = countRelativeImports(area, files);
  return {
    name: area.name,
    files: files.length,
    relativeImports: relativeImports.total,
    relativeCrossingImports: relativeImports.crossing,
    commentLines: files.reduce((total, file) => total + countCommentLines(file), 0),
    functions: measureFunctions(files, root),
    unformattedFiles: await countUnformatted(root, files),
    lint: null,
  };
}

export async function runBaseline({ root, skipTypecheck, skipLint }: BaselineOptions): Promise<BaselineReport> {
  const areas = areasOf(root);
  const filesByArea = new Map<AreaName, SourceFileEntry[]>(areas.map((area) => [area.name, loadAreaFiles(area)]));
  const [reports, typecheck] = await Promise.all([
    Promise.all(areas.map((area) => measureArea(root, area, filesByArea.get(area.name) ?? []))),
    skipTypecheck ? null : measureTypecheck(root),
  ]);
  const lintStart = performance.now();
  if (!skipLint) {
    const groups = areas.map((area) => ({
      name: area.name,
      files: (filesByArea.get(area.name) ?? []).map((file) => file.absolutePath),
    }));
    const counts = await countLintViolations(root, groups);
    for (const report of reports) report.lint = counts.get(report.name) ?? null;
  }
  const lintSeconds = skipLint ? null : Math.round((performance.now() - lintStart) / 100) / 10;
  const engineAliases = loadAliasMap(join(root, TYPECHECK_TARGETS.engine.project));
  const studioAliases = loadAliasMap(join(root, TYPECHECK_TARGETS.studio.project));
  return {
    generatedAt: new Date().toISOString(),
    areas: reports,
    engineGraph: measureEngineGraph(filesByArea.get("engine") ?? [], join(root, ENGINE_SRC), engineAliases),
    studioBoundaries: measureStudioBoundaries(filesByArea.get("studio") ?? [], join(root, STUDIO_SRC), studioAliases),
    typecheck,
    lintSeconds,
  };
}
