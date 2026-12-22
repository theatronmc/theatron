import type {
  CreateCompositionComponentInput,
  CreatePlacementInput,
  UpdateCompositionComponentInput,
  UpdatePlacementInput,
} from "@apeyron-engineering/shared-types";

export type { QuestAdvancedTransition as QuestTransitionConfirmation } from "@apeyron-engineering/shared-types";
import type { QuestAdvancedTransition as QuestTransitionConfirmation } from "@apeyron-engineering/shared-types";

export interface CompositionSaveUnitInput {
  questTransitions?: QuestTransitionConfirmation[];
  unit: {
    type:
      | "map"
      | "flow-book"
      | "flow-page"
      | "flow-node-move"
      | "conversation"
      | "quest-flow"
      | "scoped-flow"
      | "region-behaviors"
      | "resource-pack";
    resourceKey?: string;
  };
  createComponents: CreateCompositionComponentInput[];
  updateComponents: Array<{
    id: string;
    input: UpdateCompositionComponentInput & { authoringMetadata?: Record<string, unknown> };
  }>;
  deleteComponents: Array<{ id: string; expectedLockVersion: number }>;
  createPlacements: CreatePlacementInput[];
  updatePlacements: Array<{
    id: string;
    input: UpdatePlacementInput & {
      authoringMetadata?: Record<string, unknown>;
      bodyPatch?: Record<string, unknown>;
      removeBodyKeys?: string[];
      regionBehaviorsPatch?: unknown[];
    };
  }>;
  deletePlacements: Array<{ id: string; expectedLockVersion: number }>;
}
