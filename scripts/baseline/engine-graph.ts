import { join, relative } from "node:path";
import { COMPOSITION_ROOT } from "../../eslint/rules/engine-public-entry.mjs";
import { engineModuleOf, ENGINE_SRC } from "./areas.ts";
import { addEdge, listEdges, type EdgeCounts } from "./edge-counts.ts";
import { compareCodeUnits } from "./order.ts";
import { collectImports, pathInside, resolveTargetPath, type AliasMap } from "./imports.ts";
import type { EngineGraphReport, SourceFileEntry } from "./types.ts";

interface EngineEdges {
  all: EdgeCounts;
  /** Imports into another module that skip its public entry, outside the composition root. */
  bypasses: EdgeCounts;
}

const COMPOSITION_FILES = new Set(COMPOSITION_ROOT);

/** Whether `inside`, a path under the engine source, is the public entry of a module. */
function isPublicEntry(inside: string): boolean {
  const [folder, , ...rest] = inside.split("/");
  return folder === "modules" && (rest.length === 0 || rest.join("/").replace(/\.ts$/, "") === "index");
}

function countEdges(files: SourceFileEntry[], engineSrc: string, aliases: AliasMap): EngineEdges {
  const all: EdgeCounts = new Map();
  const bypasses: EdgeCounts = new Map();
  for (const file of files) {
    const fileInside = relative(engineSrc, file.absolutePath);
    const from = engineModuleOf(fileInside);
    if (from === null) continue;
    const composition = COMPOSITION_FILES.has(join(ENGINE_SRC, fileInside));
    for (const { specifier } of collectImports(file.source)) {
      const target = resolveTargetPath(file.absolutePath, specifier, aliases);
      const insideTarget = target === null ? null : pathInside(engineSrc, target);
      const to = insideTarget === null ? null : engineModuleOf(insideTarget);
      if (insideTarget === null || to === null || to === from) continue;
      addEdge(all, from, to);
      if (!composition && insideTarget.startsWith("modules/") && !isPublicEntry(insideTarget)) {
        addEdge(bypasses, from, to);
      }
    }
  }
  return { all, bypasses };
}

function mutualPairsOf(edges: EdgeCounts): EngineGraphReport["mutualPairs"] {
  const pairs: EngineGraphReport["mutualPairs"] = [];
  for (const [a, row] of edges) {
    for (const [b, aToB] of row) {
      const bToA = edges.get(b)?.get(a);
      if (bToA !== undefined && a < b) pairs.push({ a, b, aToB, bToA });
    }
  }
  return pairs.sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

function stronglyConnectedGroupsOf(edges: EdgeCounts): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];

  const connect = (node: string): void => {
    index.set(node, index.size);
    low.set(node, index.get(node) ?? 0);
    stack.push(node);
    onStack.add(node);
    for (const next of edges.get(node)?.keys() ?? []) {
      if (!index.has(next)) {
        connect(next);
        low.set(node, Math.min(low.get(node) ?? 0, low.get(next) ?? 0));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node) ?? 0, index.get(next) ?? 0));
      }
    }
    if (low.get(node) !== index.get(node)) return;
    const component: string[] = [];
    let member: string | undefined;
    do {
      member = stack.pop();
      if (member === undefined) break;
      onStack.delete(member);
      component.push(member);
    } while (member !== node);
    component.sort(compareCodeUnits);
    if (component.length > 1) components.push(component);
  };

  for (const node of [...edges.keys()].sort(compareCodeUnits)) {
    if (!index.has(node)) connect(node);
  }
  return components.sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? ""));
}

function edgesBetweenModules(edges: EdgeCounts): EdgeCounts {
  const kept: EdgeCounts = new Map();
  for (const [from, row] of edges) {
    if (from === "shared") continue;
    kept.set(from, new Map([...row].filter(([to]) => to !== "shared")));
  }
  return kept;
}

export function measureEngineGraph(files: SourceFileEntry[], engineSrc: string, aliases: AliasMap): EngineGraphReport {
  const { all, bypasses } = countEdges(files, engineSrc, aliases);
  const edges = listEdges(all);
  const moduleEdges = edgesBetweenModules(all);
  const modules = [...new Set(edges.flatMap((edge) => [edge.from, edge.to]))].sort(compareCodeUnits);
  const bypassPairs = listEdges(bypasses).sort(
    (a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
  return {
    modules,
    edges,
    mutualPairs: mutualPairsOf(moduleEdges),
    cycles: stronglyConnectedGroupsOf(moduleEdges),
    sharedIntoModules: edges.filter((edge) => edge.from === "shared"),
    publicEntryBypasses: bypassPairs.reduce((sum, pair) => sum + pair.count, 0),
    bypassPairs,
  };
}
