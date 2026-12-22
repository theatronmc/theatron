import { TOP_COUNT } from "./functions.ts";
import type { AreaReport, BaselineReport, GraphEdge, TypecheckName, TypecheckResult } from "./types.ts";

type Row = (string | number)[];

function renderTable(header: string[], rows: Row[]): string {
  const cells = [header, ...rows.map((row) => row.map(String))];
  const widths = header.map((_, column) => Math.max(...cells.map((row) => (row[column] ?? "").length)));
  const line = (row: string[]): string =>
    row
      .map((cell, column) => (column === 0 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0)))
      .join("  ");
  return [line(header), widths.map((width) => "-".repeat(width)).join("  "), ...cells.slice(1).map(line)].join("\n");
}

function section(title: string, body: string): string {
  return `${title}\n${body}`;
}

function nullable(value: number | null): string {
  return value === null ? "n/a" : String(value);
}

function areaTable(areas: AreaReport[]): string {
  const rows = areas.map((area) => [
    area.name,
    area.files,
    area.relativeImports,
    area.relativeCrossingImports,
    area.functions.over300,
    area.functions.over150,
    area.commentLines,
    nullable(area.unformattedFiles),
  ]);
  const header = ["area", "files", "relative", "crossing", "fn>300", "fn>150", "comment lines", "unformatted"];
  return renderTable(header, rows);
}

function edgeLines(edges: GraphEdge[]): string {
  return edges.map((edge) => `  ${edge.from} -> ${edge.to}: ${edge.count}`).join("\n");
}

function engineGraphText(report: BaselineReport): string {
  const graph = report.engineGraph;
  const mutual = graph.mutualPairs.map((pair) => `  ${pair.a} <-> ${pair.b}: ${pair.aToB} / ${pair.bToA}`).join("\n");
  const cycles = graph.cycles.map((cycle) => `  ${cycle.join(", ")}`).join("\n");
  const shared = edgeLines(graph.sharedIntoModules);
  const bypasses = edgeLines(graph.bypassPairs.slice(0, TOP_COUNT));
  return [
    `${graph.edges.length} module edges over ${graph.modules.length} modules`,
    `Mutual pairs between modules, without shared (${graph.mutualPairs.length}):\n${mutual || "  none"}`,
    `Cycles between modules, without shared (${graph.cycles.length}):\n${cycles || "  none"}`,
    `shared importing modules (${graph.sharedIntoModules.length} modules):\n${shared || "  none"}`,
    [`Public-entry bypasses between modules: ${graph.publicEntryBypasses}`, bypasses]
      .filter((text) => text !== "")
      .join("\n"),
  ].join("\n");
}

function studioText(report: BaselineReport): string {
  const studio = report.studioBoundaries;
  const pairs = edgeLines(studio.bypassPairs.slice(0, TOP_COUNT));
  return [
    `Public-entry bypasses between features: ${studio.publicEntryBypasses}`,
    pairs,
    `Imports from shared folders into features: ${studio.sharedFolderImportsIntoFeatures}`,
  ]
    .filter((text) => text !== "")
    .join("\n");
}

function functionsText(areas: AreaReport[]): string {
  const top = areas
    .flatMap((area) => area.functions.top)
    .sort((a, b) => b.lines - a.lines)
    .slice(0, TOP_COUNT);
  return top.map((fn) => `  ${String(fn.lines).padStart(5)}  ${fn.file}:${fn.line}  ${fn.name}`).join("\n");
}

const TYPECHECK_NAMES: TypecheckName[] = ["engine", "studio"];

function typecheckText(typecheck: Record<TypecheckName, TypecheckResult> | null): string {
  if (typecheck === null) return "skipped";
  const rows = TYPECHECK_NAMES.map((name) => {
    const { errors, errorsWithNoUncheckedIndexedAccess: strict } = typecheck[name];
    const delta = errors === null || strict === null ? "n/a" : strict - errors;
    return [name, nullable(errors), nullable(strict), delta];
  });
  return renderTable(["project", "errors", "with noUncheckedIndexedAccess", "delta"], rows);
}

function lintText(report: BaselineReport, kind: "rules" | "planned"): string {
  if (report.lintSeconds === null) return "skipped";
  const names = report.areas.map((area) => area.name);
  const rules = new Set(report.areas.flatMap((area) => Object.keys(area.lint?.[kind] ?? {})));
  const rows = [...rules].map((rule) => {
    const counts = report.areas.map((area) => area.lint?.[kind][rule] ?? 0);
    return { rule, counts, total: counts.reduce((sum, count) => sum + count, 0) };
  });
  rows.sort((a, b) => b.total - a.total || a.rule.localeCompare(b.rule));
  if (rows.length === 0) return "none";
  const body = rows.map((row) => [row.rule, ...row.counts, row.total]);
  return renderTable(["rule", ...names, "total"], body);
}

export function renderReport(report: BaselineReport): string {
  return [
    section("Areas", areaTable(report.areas)),
    section("Engine module graph", engineGraphText(report)),
    section("Studio boundaries", studioText(report)),
    section("Longest functions", functionsText(report.areas)),
    section("noUncheckedIndexedAccess", typecheckText(report.typecheck)),
    section("Lint violations per rule", lintText(report, "rules")),
    section("Planned rules, off today (counted with them on)", lintText(report, "planned")),
    ...(report.lintSeconds === null ? [] : [`Lint ran in ${report.lintSeconds}s`]),
  ].join("\n\n");
}
