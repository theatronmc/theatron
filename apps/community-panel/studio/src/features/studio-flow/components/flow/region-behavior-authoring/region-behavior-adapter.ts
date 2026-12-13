import type { useTranslations } from "next-intl";
import {
  normalizeRegionPolicy,
  type PlacementDetail,
  type RegionPolicy,
  type ScopedFlow,
} from "@apeyron-engineering/shared-types";
import {
  type CompositionSaveUnitInput,
  type RegionBehaviorLayout,
  type ZoneModule,
} from "@/features/authoring-kernel/public";
import { resolvePlacementWorldKey } from "@/features/authoring-kernel/public";

export type RegionBehaviorT = ReturnType<typeof useTranslations<"FlowRegionBehaviors">>;

export interface RegionBehaviorLoadScope {
  compositionId: string;
  regionHandle: string;
  worldKey: string;
  discoveredWorldCount: number;
}

export interface RegionBehaviorSnapshot {
  compositionId: string;
  placementId: string;
  schemaVersion: number;
  lockVersion: number;
  region: { key: string; label: string };
  behaviors: ZoneModule[];
  layout: RegionBehaviorLayout;
  policy: RegionPolicy;
  eventFlow: ScopedFlow | null;
  authoringMetadata: Record<string, unknown>;
}

export interface RegionBehaviorDraft {
  behaviors: ZoneModule[];
  layout: RegionBehaviorLayout;
}

export type RegionBehaviorLoadResult =
  | { status: "ready"; snapshot: RegionBehaviorSnapshot }
  | { status: "not-found" }
  | { status: "unsupported-format"; message: string }
  | { status: "error"; message: string };

export interface RegionBehaviorAdapter {
  load(): Promise<RegionBehaviorLoadResult>;
  save(
    snapshot: RegionBehaviorSnapshot,
    draft: RegionBehaviorDraft,
  ): Promise<RegionBehaviorSnapshot>;
}

export class RegionBehaviorConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegionBehaviorConflictError";
  }
}

interface RegionBehaviorLoadInput extends RegionBehaviorLoadScope {
  placements: PlacementDetail[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function layoutFromMetadata(value: unknown): RegionBehaviorLayout {
  if (!isRecord(value)) return {};
  const entries = Object.entries(value).flatMap(([id, position]) => {
    if (!isRecord(position)) return [];
    const x = position.x;
    const y = position.y;
    return typeof x === "number" && Number.isFinite(x) &&
      typeof y === "number" && Number.isFinite(y)
      ? [[id, { x, y }] as const]
      : [];
  });
  return Object.fromEntries(entries);
}

function behaviorsFromBody(body: Record<string, unknown>): ZoneModule[] | null {
  if (!Object.hasOwn(body, "modules")) return [];
  if (!Array.isArray(body.modules)) return null;

  const ids = new Set<string>();
  const behaviors: ZoneModule[] = [];
  for (const value of body.modules) {
    if (!isRecord(value)) return null;
    const id = value.id;
    const type = value.type;
    if (
      typeof id !== "string" ||
      id.trim().length === 0 ||
      ids.has(id) ||
      typeof type !== "string" ||
      type.trim().length === 0 ||
      !isRecord(value.config)
    ) return null;
    ids.add(id);
    behaviors.push(clone(value) as unknown as ZoneModule);
  }
  return behaviors;
}

function flowFromBody(body: Record<string, unknown>): ScopedFlow | null {
  return isRecord(body.flow) ? (clone(body.flow) as unknown as ScopedFlow) : null;
}

function hasLegacyBehaviorNodes(flow: unknown): boolean {
  if (!isRecord(flow) || !Array.isArray(flow.nodes)) return false;
  return flow.nodes.some(
    (node) =>
      isRecord(node) &&
      typeof node.nodeType === "string" &&
      node.nodeType.startsWith("module:"),
  );
}

export function regionBehaviorSnapshotFromPlacements(
  input: RegionBehaviorLoadInput,
  t: RegionBehaviorT,
): RegionBehaviorLoadResult {
  const placement = input.placements.find(
    (candidate) =>
      candidate.compositionId === input.compositionId &&
      candidate.kind === "region" &&
      resolvePlacementWorldKey(
        candidate,
        input.discoveredWorldCount,
        input.worldKey,
      ) === input.worldKey &&
      (candidate.id === input.regionHandle ||
        candidate.key === input.regionHandle ||
        candidate.authoringMetadata.zoneId === input.regionHandle),
  );

  if (!placement) return { status: "not-found" };

  if (hasLegacyBehaviorNodes(placement.body.flow)) {
    return {
      status: "unsupported-format",
      message: t("session.unsupportedFormat"),
    };
  }

  const body = placement.body;
  const metadata = clone(placement.authoringMetadata);
  const behaviors = behaviorsFromBody(body);
  if (!behaviors) {
    return { status: "error", message: t("session.malformedBehaviors") };
  }
  return {
    status: "ready",
    snapshot: {
      compositionId: input.compositionId,
      placementId: placement.id,
      schemaVersion: placement.schemaVersion,
      lockVersion: placement.lockVersion,
      region: {
        key: stringValue(body.key, placement.key),
        label: stringValue(body.label, placement.label),
      },
      behaviors,
      layout: layoutFromMetadata(metadata.regionBehaviorLayout),
      policy: normalizeRegionPolicy(body.flags),
      eventFlow: flowFromBody(body),
      authoringMetadata: metadata,
    },
  };
}

export function regionBehaviorSaveUnit(
  snapshot: RegionBehaviorSnapshot,
  draft: RegionBehaviorDraft,
): { compositionId: string; input: CompositionSaveUnitInput } {
  const authoringMetadata = {
    ...clone(snapshot.authoringMetadata),
    regionBehaviorLayout: clone(draft.layout),
  };

  return {
    compositionId: snapshot.compositionId,
    input: {
      unit: { type: "region-behaviors", resourceKey: snapshot.region.key },
      createComponents: [],
      updateComponents: [],
      deleteComponents: [],
      createPlacements: [],
      updatePlacements: [
        {
          id: snapshot.placementId,
          input: {
            regionBehaviorsPatch: clone(draft.behaviors),
            authoringMetadata,
            expectedLockVersion: snapshot.lockVersion,
            schemaVersion: snapshot.schemaVersion,
          },
        },
      ],
      deletePlacements: [],
    },
  };
}
