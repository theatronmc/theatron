import { npcEntityAuthoringProfile } from "@apeyron-engineering/shared-types";
import {
  DEFAULT_NPC_POINT,
  readPatrolRoute,
  type NpcPointMovementValue,
  type Override,
} from "@/features/authoring-kernel/public";

export type MovementChoice = "inherit" | "idle" | "roam" | "patrol";

export const SCALE_PROPERTY_KEY = "theatron:npc.appearance.scale" as const;
export const GLOW_PROPERTY_KEY = "theatron:npc.appearance.glow" as const;

export function readNpcEntityType(properties: NonNullable<Override["properties"]>): string {
  const entityTypeProperty = properties["theatron:npc.identity.entity-type"];
  return entityTypeProperty && "value" in entityTypeProperty && typeof entityTypeProperty.value === "string"
    ? entityTypeProperty.value
    : "minecraft:player";
}

export function npcAuthoringAbilities(entityType: string) {
  const authoringProfile = npcEntityAuthoringProfile(entityType);
  return {
    canEquip: (authoringProfile?.equipmentSlots.length ?? 0) > 0,
    canCarryInventory: authoringProfile?.inventory === "usable",
    canUseCombatGoals: authoringProfile?.combat.some((mode) => mode !== "passive") ?? false,
    canUseMovement: authoringProfile?.genericPropertyKeys.includes("theatron:npc.navigation.wander") ?? false,
    canEditGlow: authoringProfile?.genericPropertyKeys.includes(GLOW_PROPERTY_KEY) ?? false,
  };
}

export function npcMovementState(override: Override | undefined, isPoint: boolean) {
  const movement = override?.movement ?? null;
  const speed = override?.speed ?? null;
  const pause = override?.pauseSeconds ?? null;
  const pose = override?.pose ?? null;
  const patrol = readPatrolRoute(override?.patrol);
  const movementChoice = (movement ?? (isPoint ? "idle" : "inherit")) as MovementChoice;
  const pointMovementValue: NpcPointMovementValue = {
    movement: movementChoice === "roam" || movementChoice === "patrol" ? movementChoice : "idle",
    roamRadius: override?.roamRadius ?? DEFAULT_NPC_POINT.roamRadius,
    speed: speed === "slow" || speed === "fast" ? speed : "normal",
    pauseSeconds: pause ?? DEFAULT_NPC_POINT.pauseSeconds,
    patrol,
  };
  return {
    speed,
    pause,
    patrol,
    movementChoice,
    pointMovementValue,
    poseStatic: (pose ?? "stand") !== "stand",
  };
}
