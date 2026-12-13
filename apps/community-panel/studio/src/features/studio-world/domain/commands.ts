import type { MapMarker, MapZone, WorldMap } from "@/features/authoring-kernel/world-model/domain/model";

export type MapSelection =
  { type: "marker"; id: string } | { type: "zone"; id: string };

export function addMarker(map: WorldMap, marker: MapMarker): WorldMap {
  return { ...map, markers: [...map.markers, marker] };
}

export function addZone(map: WorldMap, zone: MapZone): WorldMap {
  return { ...map, zones: [...map.zones, zone] };
}

/** Apply shared NPC settings to every placement of the character. */
export function patchMarker(
  map: WorldMap,
  markerId: string,
  patch: Partial<MapMarker>,
): WorldMap {
  const selected = map.markers.find((marker) => marker.id === markerId)?.npcPage;
  const character = {
    ...("label" in patch ? { label: patch.label } : {}),
    ...("npc" in patch ? { npc: patch.npc } : {}),
  };
  const sameCharacter = (marker: MapMarker) =>
    selected?.subjectNodeId !== undefined && marker.npcPage?.componentId === selected.componentId
    && marker.npcPage?.subjectNodeId === selected.subjectNodeId && Object.keys(character).length > 0;
  return {
    ...map,
    markers: map.markers.map((marker) =>
      marker.id === markerId
        ? { ...marker, ...patch }
        : sameCharacter(marker)
          ? { ...marker, ...character }
          : marker,
    ),
  };
}

export function patchZone(
  map: WorldMap,
  zoneId: string,
  patch: Partial<MapZone>,
): WorldMap {
  return {
    ...map,
    zones: map.zones.map((zone) =>
      zone.id === zoneId ? { ...zone, ...patch } : zone,
    ),
  };
}

export function deleteMapSelection(
  map: WorldMap,
  selection: MapSelection,
): { map: WorldMap; unlinkedChildren: number } {
  if (selection.type === "marker") {
    return {
      map: {
        ...map,
        markers: map.markers.filter((marker) => marker.id !== selection.id),
      },
      unlinkedChildren: 0,
    };
  }

  const removed = map.zones.find((zone) => zone.id === selection.id);
  const unlinkedChildren = removed
    ? map.zones.filter((zone) => zone.parentKey === removed.key).length
    : 0;
  return {
    map: {
      ...map,
      zones: map.zones
        .filter((zone) => zone.id !== selection.id)
        .map((zone) =>
          zone.parentKey === removed?.key ? { ...zone, parentKey: null } : zone,
        ),
    },
    unlinkedChildren,
  };
}
