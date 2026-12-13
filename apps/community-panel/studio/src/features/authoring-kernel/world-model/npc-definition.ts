import {
  NPC_SCHEMA_VERSION_V2,
  type ContentPropertyValue,
  type NamespacedKey,
} from "@apeyron-engineering/shared-types";
import {
  DEFAULT_GOAL,
  DEFAULT_NAMEPLATE,
  DEFAULT_PATROL_ROUTE,
  EMPTY_EQUIPMENT,
  readNpcProperties,
} from "@/features/authoring-kernel/world-model/domain/inhabitant";
import {
  DEFAULT_NPC_POINT,
  readNpcPoint,
} from "@/features/authoring-kernel/world-model/domain/marker";
import type { MapMarker } from "@/features/authoring-kernel/world-model/domain/model";

const ENTITY_TYPE_PROPERTY = "theatron:npc.identity.entity-type" as const;

export function npcDefinitionBodyForMarker(
  marker: MapMarker,
  definitionKey: string,
): Record<string, unknown> {
  const npc = readNpcPoint(marker.npc);
  const properties: Record<NamespacedKey, ContentPropertyValue> = {
    ...readNpcProperties(npc.properties),
  };
  const entityType = entityTypeFromProperties(properties);

  properties["theatron:npc.identity.name"] = {
    type: "text",
    value: marker.label,
  };
  if (npc.skin)
    properties["theatron:npc.skin.account"] = { type: "text", value: npc.skin };
  else delete properties["theatron:npc.skin.account"];
  if (npc.skinSource?.type === "preset") {
    properties["theatron:npc.skin.preset"] = {
      type: "object",
      value: { key: npc.skinSource.presetKey },
    };
    delete properties["theatron:npc.skin.account"];
  } else {
    delete properties["theatron:npc.skin.preset"];
  }

  if (npc.movement === "roam") {
    properties["theatron:npc.navigation.wander"] = {
      type: "object",
      value: {
        enabled: true,
        mode: "roam",
        radius: npc.roamRadius,
        pauseSeconds: npc.pauseSeconds,
      },
    };
  } else {
    delete properties["theatron:npc.navigation.wander"];
  }

  properties["theatron:npc.navigation.speed"] = {
    type: "decimal",
    value: speedValue(npc.speed),
  };
  properties["theatron:npc.look-close.enabled"] = {
    type: "boolean",
    value: npc.lookClose === true,
  };
  properties["theatron:npc.animation.entity-pose"] = {
    type: "namespaced-key",
    value: `theatron:${npc.pose}` as NamespacedKey,
  };
  properties["theatron:npc.appearance.nameplate"] = {
    type: "object",
    value: { ...(npc.nameplate ?? DEFAULT_NAMEPLATE) } as Record<
      string,
      unknown
    >,
  };
  properties["theatron:npc.equipment.armor"] = {
    type: "object",
    value: {
      head: npc.equipment?.head ?? EMPTY_EQUIPMENT.head,
      chest: npc.equipment?.chest ?? EMPTY_EQUIPMENT.chest,
      legs: npc.equipment?.legs ?? EMPTY_EQUIPMENT.legs,
      feet: npc.equipment?.feet ?? EMPTY_EQUIPMENT.feet,
    },
  };
  properties["theatron:npc.equipment.hands"] = {
    type: "object",
    value: {
      hand: npc.equipment?.hand ?? EMPTY_EQUIPMENT.hand,
      offhand: npc.equipment?.offhand ?? EMPTY_EQUIPMENT.offhand,
    },
  };
  properties["theatron:npc.equipment.inventory"] = {
    type: "list",
    value: npc.inventory ?? DEFAULT_NPC_POINT.inventory,
  };
  properties["theatron:npc.combat.target"] = {
    type: "object",
    value: { ...(npc.goal ?? DEFAULT_GOAL) } as Record<string, unknown>,
  };
  if (npc.movement === "patrol") {
    const patrol = npc.patrol ?? { ...DEFAULT_PATROL_ROUTE, enabled: true };
    properties["theatron:npc.navigation.waypoints"] = {
      type: "list",
      value: patrol.points.map((point) => ({
        x: point.x,
        y: point.y,
        z: point.z,
        pauseSeconds: patrol.pauseSeconds,
      })),
    };
  } else {
    delete properties["theatron:npc.navigation.waypoints"];
  }

  return {
    schemaVersion: NPC_SCHEMA_VERSION_V2,
    id: definitionKey,
    name: marker.label,
    entityType,
    lifecycle: {
      mode: "persistent",
      respawn: {
        enabled: npc.goal?.respawnEnabled === true,
        delaySeconds: npc.goal?.respawnSeconds ?? DEFAULT_GOAL.respawnSeconds,
      },
    },
    properties,
    traits: [],
  };
}

function entityTypeFromProperties(
  properties: Record<NamespacedKey, ContentPropertyValue>,
): NamespacedKey {
  const value = properties[ENTITY_TYPE_PROPERTY];
  if (value?.type === "namespaced-key" && namespaced(value.value))
    return value.value;
  return "minecraft:player";
}

function namespaced(value: string): value is NamespacedKey {
  return /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value);
}

function speedValue(speed: string): number {
  if (speed === "slow") return 0.75;
  if (speed === "fast") return 1.5;
  return 1;
}
