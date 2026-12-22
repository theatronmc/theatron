import { MAX_MAP_VIEWPORT_SPAN, MIN_MAP_VIEWPORT_SPAN } from "@/features/authoring-kernel/domain/viewport";

const MAX_WORLD_KEY_LENGTH = 128;
const MAX_SELECTION_ID_LENGTH = 128;
const MAX_CAMERA_COORDINATE = 29_999_984;

export interface WorldMapUrlCamera {
  cx: number;
  cz: number;
  span: number;
}

export type WorldMapUrlSelection = { type: "marker"; id: string } | { type: "region"; id: string };

export interface WorldMapUrlState {
  world: string | null;
  selection: WorldMapUrlSelection | null;
  panel: "inspector" | null;
  camera: WorldMapUrlCamera | null;
}

export interface WorldMapUrlAvailability {
  worldKeys: readonly string[];
  fallbackWorld: string | null;
  markerIds: readonly string[];
  regionIds: readonly string[];
}

type SearchParams = Pick<URLSearchParams, "get" | "has">;

function boundedIdentity(value: string | null, maxLength: number): string | null {
  if (!value || value.length > maxLength) return null;
  return value;
}

function parseSelection(value: string | null): WorldMapUrlSelection | null {
  if (!value) return null;

  const separator = value.indexOf(":");
  if (separator <= 0) return null;
  const type = value.slice(0, separator);
  const encodedId = value.slice(separator + 1);
  if ((type !== "marker" && type !== "region") || !encodedId) return null;

  try {
    const id = boundedIdentity(decodeURIComponent(encodedId), MAX_SELECTION_ID_LENGTH);
    if (!id || encodeURIComponent(id) !== encodedId) return null;
    return { type, id };
  } catch {
    return null;
  }
}

function parseCamera(value: string | null): WorldMapUrlCamera | null {
  if (!value) return null;
  const values = value.split(",");
  if (values.length !== 3 || values.some((part) => part.length === 0)) return null;

  const [cx = Number.NaN, cz = Number.NaN, span = Number.NaN] = values.map(Number);
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cz) ||
    !Number.isFinite(span) ||
    Math.abs(cx) > MAX_CAMERA_COORDINATE ||
    Math.abs(cz) > MAX_CAMERA_COORDINATE ||
    span < MIN_MAP_VIEWPORT_SPAN ||
    span > MAX_MAP_VIEWPORT_SPAN
  ) {
    return null;
  }
  return { cx, cz, span };
}

function validCamera(camera: WorldMapUrlCamera | null): WorldMapUrlCamera | null {
  if (!camera) return null;
  return parseCamera(`${camera.cx},${camera.cz},${camera.span}`);
}

export function parseWorldMapUrlState(searchParams: SearchParams): WorldMapUrlState {
  const world = boundedIdentity(
    searchParams.get("world") ?? (searchParams.has("world") ? null : searchParams.get("worldKey")),
    MAX_WORLD_KEY_LENGTH,
  );
  return {
    world,
    selection: parseSelection(searchParams.get("selection")),
    panel: searchParams.get("panel") === "inspector" ? "inspector" : null,
    camera: parseCamera(searchParams.get("camera")),
  };
}

function availableSelection(
  selection: WorldMapUrlState["selection"],
  availability: WorldMapUrlAvailability,
): WorldMapUrlState["selection"] {
  if (selection?.type === "marker" && availability.markerIds.includes(selection.id)) return selection;
  if (selection?.type === "region" && availability.regionIds.includes(selection.id)) return selection;
  return null;
}

/** Applies the current World and resource catalog without leaking stale URL identity into the UI. */
export function normalizeWorldMapUrlState(
  state: WorldMapUrlState,
  availability: WorldMapUrlAvailability,
): WorldMapUrlState {
  const availableWorlds = new Set(availability.worldKeys);
  const fallbackWorld =
    availability.fallbackWorld && availableWorlds.has(availability.fallbackWorld)
      ? availability.fallbackWorld
      : (availability.worldKeys[0] ?? null);
  const world = state.world && availableWorlds.has(state.world) ? state.world : fallbackWorld;
  const selection = availableSelection(state.selection, availability);

  return {
    world,
    selection,
    panel: selection && state.panel === "inspector" ? "inspector" : null,
    camera: validCamera(state.camera),
  };
}

/** Emits only canonical, bounded URL state in the stable order used by shareable map links. */
export function serializeWorldMapUrlState(state: WorldMapUrlState): URLSearchParams {
  const searchParams = new URLSearchParams();
  const world = boundedIdentity(state.world, MAX_WORLD_KEY_LENGTH);
  const selection =
    state.selection && parseSelection(`${state.selection.type}:${encodeURIComponent(state.selection.id)}`);
  const camera = validCamera(state.camera);

  if (world) searchParams.set("world", world);
  if (selection) {
    searchParams.set("selection", `${selection.type}:${encodeURIComponent(selection.id)}`);
  }
  if (state.panel === "inspector") searchParams.set("panel", state.panel);
  if (camera) searchParams.set("camera", `${camera.cx},${camera.cz},${camera.span}`);
  return searchParams;
}

export function worldMapHref(pathname: string, state: WorldMapUrlState): string {
  const search = serializeWorldMapUrlState(state).toString();
  return search ? `${pathname}?${search}` : pathname;
}
