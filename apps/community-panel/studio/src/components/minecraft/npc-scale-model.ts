import {
  NPC_SCALE_DEFAULT,
  NPC_SCALE_MIN,
  NPC_APPEARANCE_SCALE_PROPERTY,
  resolveEffectiveNpcScale,
  type ContentPropertyValue,
  type NpcCapabilityDescriptor,
} from "@apeyron-engineering/shared-types";

export const NPC_SIZE_PRESET_IMAGES = {
  child: "/npc-preset/child.png",
  small: "/npc-preset/small.png",
  normal: "/npc-preset/normal.png",
  giant: "/npc-preset/giant.png",
} as const;

export const NPC_SIZE_PRESETS = [
  { id: "child", label: "Child", scale: 0.5, image: NPC_SIZE_PRESET_IMAGES.child },
  { id: "small", label: "Small", scale: 0.75, image: NPC_SIZE_PRESET_IMAGES.small },
  { id: "normal", label: "Normal", scale: 1, image: NPC_SIZE_PRESET_IMAGES.normal },
  { id: "giant", label: "Giant", scale: 1.5, image: NPC_SIZE_PRESET_IMAGES.giant },
] as const;

export type NpcSizePreset = (typeof NPC_SIZE_PRESETS)[number];
export type NpcSizeSelection = NpcSizePreset | { id: "custom"; label: "Custom" };

const PLAYER_STAGE_REFERENCE_ZOOM = 0.62;
const PLAYER_STAGE_FOV = 50;
const PLAYER_STAGE_MAX_DISTANCE = 256;
const PLAYER_STAGE_CAMERA_OFFSET = 4.5;
const PLAYER_STAGE_HALF_HEIGHT = 16.5;
const PLAYER_STAGE_MAX_FILL = 0.9;

export function resolveNpcScaleFromProperty(value: ContentPropertyValue | undefined): number {
  return value?.type === "object" ? resolveEffectiveNpcScale(value.value) : NPC_SCALE_DEFAULT;
}

export function npcSizeSelection(scale: number): NpcSizeSelection {
  return NPC_SIZE_PRESETS.find((preset) => preset.scale === scale) ?? { id: "custom", label: "Custom" };
}

export function npcScalePropertyFor(scale: number): ContentPropertyValue | undefined {
  return scale === NPC_SCALE_DEFAULT ? undefined : { type: "object", value: { scale } };
}

export function npcScaleSliderPosition(scale: number): number {
  return Math.log2(scale);
}

export function npcScaleFromSliderPosition(position: number): number {
  return Number((2 ** position).toFixed(4));
}

export type PlayerStageFraming = {
  zoom: number;
  fov: number;
  cameraDistance: number;
  projectedFill: number;
};

/** Fits the exact uniform model transform inside skinview3d's 256-unit camera limit. */
export function playerStageFramingForNpcScale(
  scale: number,
  referenceZoom = PLAYER_STAGE_REFERENCE_ZOOM,
): PlayerStageFraming {
  const targetFill =
    scale <= NPC_SCALE_DEFAULT
      ? scale * referenceZoom
      : Math.min(PLAYER_STAGE_MAX_FILL, referenceZoom + Math.log2(scale) * 0.07);
  const zoom = scale <= NPC_SCALE_DEFAULT ? referenceZoom : targetFill / Math.max(scale, NPC_SCALE_MIN);
  const requiredFov =
    (2 *
      Math.atan(PLAYER_STAGE_HALF_HEIGHT / ((PLAYER_STAGE_MAX_DISTANCE - PLAYER_STAGE_CAMERA_OFFSET) * zoom)) *
      180) /
    Math.PI;
  const fov = Math.min(110, Math.max(PLAYER_STAGE_FOV, requiredFov + 1));
  const cameraDistance = Math.min(
    PLAYER_STAGE_MAX_DISTANCE,
    PLAYER_STAGE_CAMERA_OFFSET + PLAYER_STAGE_HALF_HEIGHT / Math.tan((fov * Math.PI) / 360) / zoom,
  );
  const projectedFill =
    (PLAYER_STAGE_HALF_HEIGHT * scale) /
    ((cameraDistance - PLAYER_STAGE_CAMERA_OFFSET) * Math.tan((fov * Math.PI) / 360));
  return { zoom, fov, cameraDistance, projectedFill };
}

export type PlayerStageViewer = {
  playerObject: { scale: { setScalar(value: number): unknown } };
  zoom: number;
  fov: number;
};

/** Production collaboration seam: update the existing viewer, never replace it. */
export function updatePlayerStage<T extends PlayerStageViewer>(
  viewer: T,
  scale: number,
  referenceZoom = PLAYER_STAGE_REFERENCE_ZOOM,
): T {
  const framing = playerStageFramingForNpcScale(scale, referenceZoom);
  viewer.playerObject.scale.setScalar(scale);
  viewer.fov = framing.fov;
  viewer.zoom = framing.zoom;
  return viewer;
}

export function npcScaleControlAvailable(
  entityType: string,
  source: "server" | "pinned" | undefined,
  descriptors: readonly {
    key: string;
    support: NpcCapabilityDescriptor["support"];
    entityTypes?: readonly string[];
  }[],
): boolean {
  if (entityType !== "minecraft:player" || source !== "server") return false;
  const descriptor = descriptors.find((item) => item.key === NPC_APPEARANCE_SCALE_PROPERTY);
  return (
    descriptor?.support === "editable" &&
    (!descriptor.entityTypes || descriptor.entityTypes.includes("minecraft:player"))
  );
}
