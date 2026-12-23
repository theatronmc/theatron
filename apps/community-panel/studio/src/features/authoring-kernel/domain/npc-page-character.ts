import {
  followsNpcName,
  npcPageName,
  isRecord,
  recordOrNull,
  nonEmptyStringOrNull,
  finiteNumberOrNull,
  npcDefinitionNode,
  npcPlacementSubject,
  type FlowBookBody,
  type FlowPageNode,
  type NamespacedKey,
  type NpcPageBody,
} from "@apeyron-engineering/shared-types";
import { DEFAULT_GOAL, DEFAULT_NAMEPLATE, readPatrolRoute } from "@/features/authoring-kernel/domain/inhabitant";
import { DEFAULT_NPC_POINT } from "@/features/authoring-kernel/domain/marker";
import type { MapMarker } from "@/features/authoring-kernel/domain/model";
import { FOCUS_MAP_VIEWPORT_SPAN } from "@/features/authoring-kernel/domain/viewport";
import { worldMapHref } from "@/features/authoring-kernel/domain/world-map-url";
import { canonicalStudioPath } from "@/lib/studio-route-contract";
import { npcDefinitionBodyForMarker } from "./npc-definition";

export interface NpcPageRow {
  id: string;
  key: string;
  label: string;
  body: NpcPageBody;
}

export function npcPageMarkers(row: NpcPageRow): MapMarker[] {
  return row.body.nodes.filter((node) => node.nodeType === "placement").map((node) => npcPageMarker(row, node));
}

export function npcPageMarker(row: NpcPageRow, standing: FlowPageNode | null, subjectNodeId?: string): MapMarker {
  const page = row.body;
  const character = standing ? npcPlacementSubject(page, standing.id) : npcDefinitionNode(page, subjectNodeId);
  if (!character) throw new Error("Choose an explicit NPC node.");
  const definition = recordOrNull(character?.config.definition);
  const position = recordOrNull(standing?.config.position) ?? {};
  const orientation = recordOrNull(standing?.config.orientation);
  return {
    id: standing ? npcPageMarkerId(page.pageId, standing.id) : `page:${page.pageId}`,
    npcPage: { componentId: row.id, pageId: page.pageId, nodeId: standing?.id ?? null, subjectNodeId: character.id },
    key:
      nonEmptyStringOrNull(standing?.config.key) ??
      nonEmptyStringOrNull(standing?.config.resourceKey) ??
      nonEmptyStringOrNull(character?.config.key) ??
      row.key,
    kind: "npc",
    label: nonEmptyStringOrNull(definition?.name) ?? nonEmptyStringOrNull(character?.config.label) ?? row.label,
    x: finiteNumberOrNull(position.x) ?? 0,
    z: finiteNumberOrNull(position.z) ?? 0,
    y: finiteNumberOrNull(position.y) ?? null,
    ...(orientation
      ? {
          orientation: {
            yaw: finiteNumberOrNull(orientation.yaw) ?? 0,
            pitch: finiteNumberOrNull(orientation.pitch) ?? 0,
          },
        }
      : {}),
    npc: npcPointSettings(definition, recordOrNull(standing?.config.overrides)),
  };
}

export function npcPageMarkerId(pageId: string, nodeId: string): string {
  return `${pageId}/${nodeId}`;
}

export function npcPlacementMapPath(serverId: string, pageId: string, placement: FlowPageNode): string {
  const position = recordOrNull(placement.config.position) ?? {};
  return worldMapHref(canonicalStudioPath(serverId, "map"), {
    world: nonEmptyStringOrNull(placement.config.world),
    selection: { type: "marker", id: npcPageMarkerId(pageId, placement.id) },
    panel: "inspector",
    camera: {
      cx: finiteNumberOrNull(position.x) ?? 0,
      cz: finiteNumberOrNull(position.z) ?? 0,
      span: FOCUS_MAP_VIEWPORT_SPAN,
    },
  });
}

export function withPageCharacter(page: NpcPageBody, marker: MapMarker): NpcPageBody {
  const character = marker.npcPage?.nodeId
    ? npcPlacementSubject(page, marker.npcPage.nodeId)
    : npcDefinitionNode(page, marker.npcPage?.subjectNodeId);
  if (!character) throw new Error("NPC identity not found.");
  const definition = mergeDefinitionBody(
    recordOrNull(character.config.definition) ?? {},
    npcDefinitionBodyForMarker(marker, String(character.config.key)),
  );
  return {
    ...page,
    nodes: page.nodes.map((node) =>
      node === character ? { ...node, config: { ...node.config, label: marker.label, definition } } : node,
    ),
  };
}

export function followedNpcPageName(
  page: { authoringMetadata: Record<string, unknown>; body: NpcPageBody },
  next: NpcPageBody,
): string | null {
  if (!followsNpcName(page.authoringMetadata)) return null;
  const name = npcPageName(next);
  return name !== null && name !== npcPageName(page.body) ? name : null;
}

export function withBookPageLabel(book: FlowBookBody, pageId: string, label: string): FlowBookBody {
  return { ...book, pages: book.pages.map((entry) => (entry.id === pageId ? { ...entry, label } : entry)) };
}

export function npcPointSettings(
  definition: Record<string, unknown> | null,
  placementOverrides: Record<string, unknown> | null,
): NonNullable<MapMarker["npc"]> {
  const properties = recordOrNull(definition?.properties) ?? {};
  const wander = propertyObject(properties["theatron:npc.navigation.wander"]);
  const waypoints = propertyValue(properties["theatron:npc.navigation.waypoints"]);
  const first = Array.isArray(waypoints) && isRecord(waypoints[0]) ? waypoints[0] : {};
  const armor = propertyObject(properties["theatron:npc.equipment.armor"]);
  const hands = propertyObject(properties["theatron:npc.equipment.hands"]);
  const inventory = propertyValue(properties["theatron:npc.equipment.inventory"]);
  const skin = propertyText(properties["theatron:npc.skin.account"]);
  const preset = propertyObject(properties["theatron:npc.skin.preset"]);
  const overrides = placementOverrides ?? {};
  const entityType = nonEmptyStringOrNull(definition?.entityType);
  const goal = propertyObject(properties["theatron:npc.combat.target"]);
  const nameplate = propertyObject(properties["theatron:npc.appearance.nameplate"]);
  let skinSource: NonNullable<MapMarker["npc"]>["skinSource"] = null;
  if (typeof preset.key === "string") skinSource = { type: "preset", presetKey: preset.key };
  else if (skin) skinSource = { type: "mojang-account", username: skin };
  let movement: NonNullable<MapMarker["npc"]>["movement"] = "idle";
  if (Array.isArray(waypoints)) movement = "patrol";
  else if (wander.enabled === true || wander.mode === "roam") movement = "roam";
  return {
    ...DEFAULT_NPC_POINT,
    name: null,
    skin,
    skinSource,
    movement,
    roamRadius: finiteNumberOrNull(wander.radius) ?? DEFAULT_NPC_POINT.roamRadius,
    pauseSeconds: finiteNumberOrNull(wander.pauseSeconds) ?? DEFAULT_NPC_POINT.pauseSeconds,
    equipment: {
      hand: nonEmptyStringOrNull(hands.hand),
      offhand: nonEmptyStringOrNull(hands.offhand),
      head: nonEmptyStringOrNull(armor.head),
      chest: nonEmptyStringOrNull(armor.chest),
      legs: nonEmptyStringOrNull(armor.legs),
      feet: nonEmptyStringOrNull(armor.feet),
    },
    goal: Object.keys(goal).length > 0 ? (goal as unknown as NonNullable<MapMarker["npc"]>["goal"]) : DEFAULT_GOAL,
    inventory: Array.isArray(inventory) ? (inventory as NonNullable<MapMarker["npc"]>["inventory"]) : [],
    lookClose:
      typeof propertyValue(properties["theatron:npc.look-close.enabled"]) === "boolean"
        ? (propertyValue(properties["theatron:npc.look-close.enabled"]) as boolean)
        : null,
    nameplate:
      Object.keys(nameplate).length > 0
        ? (nameplate as unknown as NonNullable<MapMarker["npc"]>["nameplate"])
        : DEFAULT_NAMEPLATE,
    patrol: Array.isArray(waypoints)
      ? readPatrolRoute({ enabled: true, points: waypoints, pauseSeconds: finiteNumberOrNull(first.pauseSeconds) ?? 2 })
      : null,
    properties: {
      ...structuredClone(properties),
      ...(entityType
        ? {
            "theatron:npc.identity.entity-type": {
              type: "namespaced-key",
              value: entityType as NamespacedKey,
            },
          }
        : {}),
      ...overrides,
    },
  };
}

function mergeDefinitionBody(
  original: Record<string, unknown>,
  generated: Record<string, unknown>,
): Record<string, unknown> {
  const originalLifecycle = recordOrNull(original.lifecycle) ?? {};
  const generatedLifecycle = recordOrNull(generated.lifecycle) ?? {};
  const originalProperties = recordOrNull(original.properties) ?? {};
  const generatedProperties = recordOrNull(generated.properties) ?? {};
  const properties = { ...originalProperties };
  for (const key of PROFILE_OWNED_OPTIONAL_PROPERTIES) {
    if (!(key in generatedProperties)) delete properties[key];
  }
  for (const [key, value] of Object.entries(generatedProperties))
    properties[key] = mergeProperty(originalProperties[key], value);
  return {
    ...original,
    ...generated,
    lifecycle: {
      ...originalLifecycle,
      ...generatedLifecycle,
      respawn: {
        ...(recordOrNull(originalLifecycle.respawn) ?? {}),
        ...(recordOrNull(generatedLifecycle.respawn) ?? {}),
      },
    },
    properties,
    traits: original.traits ?? generated.traits,
  };
}

const PROFILE_OWNED_OPTIONAL_PROPERTIES = [
  "theatron:npc.skin.account",
  "theatron:npc.skin.preset",
  "theatron:npc.navigation.wander",
  "theatron:npc.navigation.waypoints",
] as const;

function mergeProperty(original: unknown, generated: unknown): unknown {
  if (!isRecord(original) || !isRecord(generated)) return generated;
  const originalValue = recordOrNull(original.value);
  const generatedValue = recordOrNull(generated.value);
  return {
    ...original,
    ...generated,
    ...(originalValue && generatedValue ? { value: { ...originalValue, ...generatedValue } } : {}),
  };
}

function propertyValue(value: unknown): unknown {
  return isRecord(value) ? value.value : undefined;
}
function propertyObject(value: unknown): Record<string, unknown> {
  return recordOrNull(propertyValue(value)) ?? {};
}
function propertyText(value: unknown): string | null {
  return nonEmptyStringOrNull(propertyValue(value));
}
