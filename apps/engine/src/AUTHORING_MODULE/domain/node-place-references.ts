import type { FlowPageNode } from "@apeyron-engineering/shared-types";

export interface NodePlaceReference {
  path: string;
  key: string;
  markerKind: "poi" | "spawn";
  destinationKind: "world-point" | "spawn";
}

/** Declared location references, shared by draft admission and runtime compilation. */
export function nodePlaceReferences(node: Pick<FlowPageNode, "nodeType" | "config">): NodePlaceReference[] {
  if (node.nodeType === "action.player-checkpoint") {
    return typeof node.config.pointKey === "string"
      ? [{ path: "pointKey", key: node.config.pointKey, markerKind: "poi", destinationKind: "world-point" }]
      : [];
  }
  if (node.nodeType !== "action.player-teleport") return [];
  const destination = node.config.destination;
  if (!destination || typeof destination !== "object" || Array.isArray(destination)) return [];
  const target = destination as Record<string, unknown>;
  if (target.kind !== "world-point" && target.kind !== "spawn") return [];
  const field = target.kind === "world-point" ? "pointKey" : "spawnKey";
  const key = target[field];
  return typeof key === "string"
    ? [
        {
          path: `destination.${field}`,
          key,
          markerKind: target.kind === "spawn" ? "spawn" : "poi",
          destinationKind: target.kind,
        },
      ]
    : [];
}

export function placeReferenceIndex(
  rows: readonly { kind: string; key: string; body: Record<string, unknown> }[],
): ReadonlySet<string> {
  return new Set(rows.filter((row) => row.kind === "world-point").map((row) => `${row.body.kind}\u0000${row.key}`));
}

export function hasPlaceReference(index: ReadonlySet<string>, reference: NodePlaceReference): boolean {
  return index.has(`${reference.markerKind}\u0000${reference.key}`);
}
