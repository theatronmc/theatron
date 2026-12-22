import { isDeepStrictEqual } from "node:util";
import { canonicalJson, type BookPageBody } from "@apeyron-engineering/shared-types";

const MAP_FIELDS: Readonly<Record<string, readonly string[]>> = {
  placement: ["world", "position", "orientation"],
  area: ["world", "shape.vertices"],
  point: ["world", "x", "z", "y"],
  spawn: ["world", "x", "z", "y"],
};

/** Map authority follows individual nodes; unrelated page content must remain byte-equivalent. */
export function isMapPageUpdate(
  stored: { body: BookPageBody; label: string; authoringMetadata: Record<string, unknown> },
  next: { body: BookPageBody; label?: string; authoringMetadata?: Record<string, unknown> },
): boolean {
  if (
    (next.label !== undefined && next.label !== stored.label) ||
    (next.authoringMetadata !== undefined && !isDeepStrictEqual(next.authoringMetadata, stored.authoringMetadata))
  )
    return false;
  const before = stored.body,
    after = next.body;
  if (!before.nodes.some((node) => node.nodeType === "region" || MAP_FIELDS[node.nodeType])) return false;
  const kept = new Set(after.nodes.map((node) => node.id));
  const existing = new Set(before.nodes.map((node) => node.id));
  const removed = new Set(
    before.nodes
      .filter((node) => ["placement", "area"].includes(node.nodeType) && !kept.has(node.id))
      .map((node) => node.id),
  );
  const added = after.nodes.filter((node) => !existing.has(node.id));
  for (const node of added) {
    if (
      node.nodeType !== "area" ||
      canonicalJson(withoutFields(node.config, MAP_FIELDS.area ?? [])) !==
        canonicalJson({ shape: { yMin: null, yMax: null } })
    )
      return false;
    const edges = after.edges.filter((edge) => edge.source === node.id || edge.target === node.id);
    const edge = edges[0];
    if (
      edges.length !== 1 ||
      !edge ||
      edge.target !== node.id ||
      edge.sourcePort !== "region" ||
      edge.targetPort !== "subject" ||
      edge.waitSeconds !== undefined
    )
      return false;
    if (!before.nodes.some((subject) => subject.id === edge.source && subject.nodeType === "region")) return false;
    if (
      before.edges.some(
        (binding) =>
          binding.source === edge.source &&
          before.nodes.some((prior) => prior.id === binding.target && prior.nodeType === "area"),
      )
    )
      return false;
  }
  const unowned = (page: BookPageBody, dropped: ReadonlySet<string>) =>
    canonicalJson({
      ...page,
      nodes: page.nodes
        .filter((node) => !dropped.has(node.id))
        .map((node) => ({ ...node, config: withoutFields(node.config, MAP_FIELDS[node.nodeType] ?? []) })),
      edges: page.edges.filter((edge) => !dropped.has(edge.source) && !dropped.has(edge.target)),
    });
  return unowned(before, removed) === unowned(after, new Set(added.map((node) => node.id)));
}

function withoutFields(config: Record<string, unknown>, paths: readonly string[]): Record<string, unknown> {
  const result = structuredClone(config);
  for (const path of paths) {
    const parts = path.split(".");
    let owner = result;
    for (const key of parts.slice(0, -1)) {
      const value = owner[key];
      if (!value || typeof value !== "object" || Array.isArray(value)) break;
      owner = value as Record<string, unknown>;
    }
    delete owner[parts.at(-1)!];
  }
  return result;
}
