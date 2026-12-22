import type { GraphEdge } from "./types.ts";

export type EdgeCounts = Map<string, Map<string, number>>;

export function addEdge(edges: EdgeCounts, from: string, to: string): void {
  const row = edges.get(from) ?? new Map<string, number>();
  row.set(to, (row.get(to) ?? 0) + 1);
  edges.set(from, row);
}

export function listEdges(edges: EdgeCounts): GraphEdge[] {
  const list = [...edges].flatMap(([from, row]) =>
    [...row].map(([to, count]) => ({ from, to, count })),
  );
  return list.sort(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
}
