import {
  npcPageName,
  npcDefinitionNode,
  npcPlacementSubject,
  type ContentPropertyValue,
  type FlowBookBody,
  type FlowPageNode,
  type NamespacedKey,
  type NpcPageBody,
} from "@apeyron-engineering/shared-types";
import {
  DEFAULT_GOAL,
  DEFAULT_NAMEPLATE,
  readPatrolRoute,
} from "@/features/authoring-kernel/world-model/domain/inhabitant";
import { DEFAULT_NPC_POINT } from "@/features/authoring-kernel/world-model/domain/marker";
import type { MapMarker } from "@/features/authoring-kernel/world-model/domain/model";
import { FOCUS_MAP_VIEWPORT_SPAN } from "@/features/authoring-kernel/world-model/domain/viewport";
import { worldMapHref } from "@/features/authoring-kernel/world-model/world-map-url";
import { canonicalStudioPath } from "@/lib/studio-route-contract";
import { npcDefinitionBodyForMarker } from "./npc-definition";

export interface NpcPageRow {
  id: string;
  key: string;
  label: string;
  body: NpcPageBody;
}

/** Projects one marker per placement node with the NPC's authored settings. */
export function npcPageMarkers(row: NpcPageRow): MapMarker[] {
  return row.body.nodes.filter((node) => node.nodeType === "placement").map((node) => npcPageMarker(row, node));
}

/** A null placement projects an unplaced NPC marker. */
export function npcPageMarker(row: NpcPageRow, standing: FlowPageNode | null, subjectNodeId?: string): MapMarker {
  const page = row.body;
  const character = standing ? npcPlacementSubject(page, standing.id) : npcDefinitionNode(page, subjectNodeId);
  if (!character) throw new Error("Choose an explicit NPC node.");
  const definition = recordValue(character?.config.definition);
  const position = recordValue(standing?.config.position) ?? {};
  const orientation = recordValue(standing?.config.orientation);
  return {
    id: standing ? npcPageMarkerId(page.pageId, standing.id) : `page:${page.pageId}`,
    npcPage: { componentId: row.id, pageId: page.pageId, nodeId: standing?.id ?? null, subjectNodeId: character.id },
    key:
      stringValue(standing?.config.key) ??
      stringValue(standing?.config.resourceKey) ??
      stringValue(character?.config.key) ??
      row.key,
    kind: "npc",
    label: stringValue(definition?.name) ?? stringValue(character?.config.label) ?? row.label,
    x: numberValue(position.x) ?? 0,
    z: numberValue(position.z) ?? 0,
    y: numberValue(position.y) ?? null,
    ...(orientation
      ? { orientation: { yaw: numberValue(orientation.yaw) ?? 0, pitch: numberValue(orientation.pitch) ?? 0 } }
      : {}),
    npc: npcPointSettings(definition, recordValue(standing?.config.overrides)),
  };
}

/** Includes the page ID because node IDs are only unique within a page. */
export function npcPageMarkerId(pageId: string, nodeId: string): string {
  return `${pageId}/${nodeId}`;
}

/** Opens the placement's world with the marker centered and selected. */
export function npcPlacementMapPath(serverId: string, pageId: string, placement: FlowPageNode): string {
  const position = recordValue(placement.config.position) ?? {};
  return worldMapHref(canonicalStudioPath(serverId, "map"), {
    world: stringValue(placement.config.world),
    selection: { type: "marker", id: npcPageMarkerId(pageId, placement.id) },
    panel: "inspector",
    camera: { cx: numberValue(position.x) ?? 0, cz: numberValue(position.z) ?? 0, span: FOCUS_MAP_VIEWPORT_SPAN },
  });
}

/** Merges the marker's NPC fields into the page while preserving unrelated graph data. */
export function withPageCharacter(page: NpcPageBody, marker: MapMarker): NpcPageBody {
  const character = marker.npcPage?.nodeId
    ? npcPlacementSubject(page, marker.npcPage.nodeId)
    : npcDefinitionNode(page, marker.npcPage?.subjectNodeId);
  if (!character) throw new Error("NPC identity not found.");
  const definition = mergeDefinitionBody(
    recordValue(character.config.definition) ?? {},
    npcDefinitionBodyForMarker(marker, String(character.config.key)),
  );
  return {
    ...page,
    nodes: page.nodes.map((node) =>
      node === character ? { ...node, config: { ...node.config, label: marker.label, definition } } : node,
    ),
  };
}

/** A generated page name follows the NPC name until the author renames the page. */
export function followedNpcPageName(
  page: { authoringMetadata: Record<string, unknown>; body: NpcPageBody },
  next: NpcPageBody,
): string | null {
  if (page.authoringMetadata.generatedName !== true) return null;
  const name = npcPageName(next);
  return name !== null && name !== npcPageName(page.body) ? name : null;
}

export function withBookPageLabel(book: FlowBookBody, pageId: string, label: string): FlowBookBody {
  return { ...book, pages: book.pages.map((entry) => (entry.id === pageId ? { ...entry, label } : entry)) };
}

/** Applies placement overrides on top of definition properties. */
export function npcPointSettings(
  definition: Record<string, unknown> | null,
  placementOverrides: Record<string, unknown> | null,
): NonNullable<MapMarker["npc"]> {
  const properties = recordValue(definition?.properties) ?? {};
  const wander = propertyObject(properties["theatron:npc.navigation.wander"]);
  const waypoints = propertyValue(properties["theatron:npc.navigation.waypoints"]);
  const first = Array.isArray(waypoints) && isRecord(waypoints[0]) ? waypoints[0] : {};
  const armor = propertyObject(properties["theatron:npc.equipment.armor"]);
  const hands = propertyObject(properties["theatron:npc.equipment.hands"]);
  const inventory = propertyValue(properties["theatron:npc.equipment.inventory"]);
  const skin = propertyText(properties["theatron:npc.skin.account"]);
  const preset = propertyObject(properties["theatron:npc.skin.preset"]);
  const overrides = placementOverrides ?? {};
  const entityType = stringValue(definition?.entityType);
  const goal = propertyObject(properties["theatron:npc.combat.target"]);
  const nameplate = propertyObject(properties["theatron:npc.appearance.nameplate"]);
  return {
    ...DEFAULT_NPC_POINT,
    name: null,
    skin,
    skinSource:
      typeof preset.key === "string"
        ? { type: "preset", presetKey: preset.key }
        : skin
          ? { type: "mojang-account", username: skin }
          : null,
    movement: Array.isArray(waypoints) ? "patrol" : wander.enabled === true || wander.mode === "roam" ? "roam" : "idle",
    roamRadius: numberValue(wander.radius) ?? DEFAULT_NPC_POINT.roamRadius,
    pauseSeconds: numberValue(wander.pauseSeconds) ?? DEFAULT_NPC_POINT.pauseSeconds,
    equipment: {
      hand: stringValue(hands.hand),
      offhand: stringValue(hands.offhand),
      head: stringValue(armor.head),
      chest: stringValue(armor.chest),
      legs: stringValue(armor.legs),
      feet: stringValue(armor.feet),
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
      ? readPatrolRoute({ enabled: true, points: waypoints, pauseSeconds: numberValue(first.pauseSeconds) ?? 2 })
      : null,
    properties: {
      ...structuredClone(properties),
      ...(entityType
        ? {
            "theatron:npc.identity.entity-type": {
              type: "namespaced-key",
              value: entityType as NamespacedKey,
            } as ContentPropertyValue,
          }
        : {}),
      ...overrides,
    } as NonNullable<MapMarker["npc"]>["properties"],
  };
}

function mergeDefinitionBody(
  original: Record<string, unknown>,
  generated: Record<string, unknown>,
): Record<string, unknown> {
  const originalLifecycle = recordValue(original.lifecycle) ?? {};
  const generatedLifecycle = recordValue(generated.lifecycle) ?? {};
  const originalProperties = recordValue(original.properties) ?? {};
  const generatedProperties = recordValue(generated.properties) ?? {};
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
        ...(recordValue(originalLifecycle.respawn) ?? {}),
        ...(recordValue(generatedLifecycle.respawn) ?? {}),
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
  const originalValue = recordValue(original.value);
  const generatedValue = recordValue(generated.value);
  return {
    ...original,
    ...generated,
    ...(originalValue && generatedValue ? { value: { ...originalValue, ...generatedValue } } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function recordValue(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}
function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function propertyValue(value: unknown): unknown {
  return isRecord(value) ? value.value : undefined;
}
function propertyObject(value: unknown): Record<string, unknown> {
  return recordValue(propertyValue(value)) ?? {};
}
function propertyText(value: unknown): string | null {
  return stringValue(propertyValue(value));
}
