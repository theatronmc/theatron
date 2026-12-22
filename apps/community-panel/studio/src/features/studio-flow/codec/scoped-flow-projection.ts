import type { ScopedFlow, ScopedFlowAuthoringProjection } from "@apeyron-engineering/shared-types";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/save-units/contract";

export interface ScopedFlowAuthoringSnapshot {
  compositionId: string;
  revision: string;
  focus: ScopedFlowAuthoringProjection["focus"];
  owner: ScopedFlowAuthoringProjection["owner"];
  flow: ScopedFlow;
  destinations: ScopedFlowAuthoringProjection["destinations"];
  storyResources: ScopedFlowAuthoringProjection["storyResources"];
}

/** Contextual Story resources created atomically with one scoped Flow save. */
export interface ScopedFlowStoryResourceCreate {
  kind: "variable" | "external-value";
  key: string;
  label: string;
  body: Record<string, unknown>;
  authoringMetadata?: Record<string, unknown>;
  schemaVersion?: number;
}

const EMPTY_FLOW: ScopedFlow = { schemaVersion: 1, nodes: [], edges: [] };

export function scopedFlowProjectionToSnapshot(projection: ScopedFlowAuthoringProjection): ScopedFlowAuthoringSnapshot {
  return {
    compositionId: projection.composition.id,
    revision: projection.revision,
    focus: structuredClone(projection.focus),
    owner: structuredClone(projection.owner),
    flow: readScopedFlow(projection.flow),
    destinations: structuredClone(projection.destinations),
    storyResources: structuredClone(projection.storyResources),
  };
}

export function scopedFlowSaveInput(
  snapshot: ScopedFlowAuthoringSnapshot,
  flow: ScopedFlow,
  storyResourceCreates: ScopedFlowStoryResourceCreate[] = [],
): CompositionSaveUnitInput {
  return {
    unit: { type: "scoped-flow", resourceKey: snapshot.focus.key },
    createComponents: storyResourceCreates,
    updateComponents: [],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [
      {
        id: snapshot.focus.id,
        input: {
          bodyPatch: { flow: structuredClone(flow) },
          expectedLockVersion: snapshot.focus.lockVersion,
          schemaVersion: snapshot.focus.schemaVersion,
        },
      },
    ],
    deletePlacements: [],
  };
}

export function scopedFlowAcceptedWithoutRefresh(
  snapshot: ScopedFlowAuthoringSnapshot,
  flow: ScopedFlow,
): ScopedFlowAuthoringSnapshot {
  return {
    ...snapshot,
    flow: structuredClone(flow),
    focus: { ...snapshot.focus, lockVersion: snapshot.focus.lockVersion + 1 },
  };
}

function readScopedFlow(value: Record<string, unknown> | null): ScopedFlow {
  if (!value) return structuredClone(EMPTY_FLOW);
  if (value.schemaVersion !== 1 || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    throw new Error("The saved Flow can't be read.");
  }
  return structuredClone(value) as unknown as ScopedFlow;
}
