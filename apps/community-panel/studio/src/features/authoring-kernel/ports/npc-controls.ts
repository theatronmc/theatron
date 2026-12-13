"use client";

import type { NpcOrientation } from "@apeyron-engineering/shared-types";
import type { NpcPointSettings } from "@/features/authoring-kernel/world-model/domain/marker";
import { createPort } from "./create-port";

export type NpcPointMovementValue = Pick<
  NpcPointSettings,
  "movement" | "roamRadius" | "speed" | "pauseSeconds" | "patrol"
>;

export interface NpcPointMovementControlsProps {
  value: NpcPointMovementValue;
  onChange: (next: NpcPointMovementValue) => void;
  patrolAnchorAvailable: boolean;
  onOpenPatrol: () => void;
  /** Shows the patrol points and a link to the map. */
  showPatrolRoute?: boolean;
}

export const { Provider: NpcPointMovementControlsProvider, usePort: useNpcPointMovementControls } =
  createPort<NpcPointMovementControlsProps>("useNpcPointMovementControls");

export interface NpcOrientationPreviewProps {
  npc: NpcPointSettings;
  orientation: NpcOrientation;
  hasAuthoredOrientation: boolean;
  onChange: (next: NpcOrientation) => void;
}

export const { Provider: NpcOrientationPreviewProvider, usePort: useNpcOrientationPreview } =
  createPort<NpcOrientationPreviewProps>("useNpcOrientationPreview");
