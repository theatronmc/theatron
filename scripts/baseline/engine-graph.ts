import { relative } from "node:path";
import { engineModuleOf } from "./areas.ts";
import { addEdge, listEdges, type EdgeCounts } from "./edge-counts.ts";
import {
  collectImports,
  pathInside,
  resolveTargetPath,
  type AliasMap,
} from "./imports.ts";
import type { EngineGraphReport, SourceFileEntry } from "./types.ts";

function countEdges(
  files: SourceFileEntry[],
  engineSrc: string,
  aliases: AliasMap,
): EdgeCounts {
  const edges: EdgeCounts = new Map();
  for (const file of files) {
    const from = engineModuleOf(relative(engineSrc, file.absolutePath));
    if (from === null) continue;
    for (const { specifier } of collectImports(file.source)) {
      const target = resolveTargetPath(file.absolutePath, specifier, aliases);
      const insideTarget =
        target === null ? null : pathInside(engineSrc, target);
      const to = insideTarget === null ? null : engineModuleOf(insideTarget);
      if (to === null || to === from) continue;
      addEdge(edges, from, to);
    }
  }
  return edges;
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
    if (component.length > 1) components.push(component.sort());
  };

  for (const node of [...edges.keys()].sort()) {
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

export function measureEngineGraph(
  files: SourceFileEntry[],
  engineSrc: string,
  aliases: AliasMap,
): EngineGraphReport {
  const counts = countEdges(files, engineSrc, aliases);
  const edges = listEdges(counts);
  const moduleEdges = edgesBetweenModules(counts);
  const modules = [
    ...new Set(edges.flatMap((edge) => [edge.from, edge.to])),
  ].sort();
  return {
    modules,
    edges,
    mutualPairs: mutualPairsOf(moduleEdges),
    cycles: stronglyConnectedGroupsOf(moduleEdges),
    sharedIntoModules: edges.filter((edge) => edge.from === "shared"),
  };
}
