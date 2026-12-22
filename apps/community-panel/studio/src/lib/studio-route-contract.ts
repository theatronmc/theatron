export const STUDIO_DESTINATIONS = {
  map: "map",
  items: "items",
  economy: "economy",
  flow: "flow",
  npcs: "npcs",
  scenarios: "scenarios",
} as const;

export type StudioDestination = keyof typeof STUDIO_DESTINATIONS;

const RECOGNIZED_STUDIO_SEARCH_PARAMS = new Set([
  "world",
  "worldKey",
  "selection",
  "panel",
  "camera",
  "focus",
  "scope",
  "npc",
  "return",
  "questKey",
  "nodeId",
]);
const MAX_RECOGNIZED_STUDIO_SEARCH_PARAM_LENGTH = 512;
const STUDIO_SERVER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Pick<URLSearchParams, "entries">;
export type StudioPageSearchParams = Record<string, string | string[] | undefined>;

/** Accepts only the UUID identity carried by the dynamic server route segment. */
export function parseStudioServerId(value: unknown): string | null {
  return typeof value === "string" && STUDIO_SERVER_ID.test(value) ? value : null;
}

export function canonicalPublishPath(serverId: string): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/publish`;
}

export function canonicalStudioPath(serverId: string, destination: StudioDestination): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/studio/${STUDIO_DESTINATIONS[destination]}`;
}

function npcFocusKey(focus: string | { pageId: string; subjectNodeId?: string }): string {
  if (typeof focus === "string") return focus;
  return focus.subjectNodeId ? `node:${focus.subjectNodeId}` : `page:${focus.pageId}`;
}

/** The NPC sheet accepts a roster key or the NPC reference carried by a map marker. */
export function npcSheetPath(
  serverId: string,
  worldKey: string,
  focus: string | { pageId: string; subjectNodeId?: string },
): string {
  const resourceKey = npcFocusKey(focus);
  return `${canonicalStudioPath(serverId, "npcs")}?world=${encodeURIComponent(worldKey)}&focus=${encodeURIComponent(resourceKey)}`;
}

export type StudioFlowScope = "region" | "point";

const STUDIO_FLOW_SCOPE_SEGMENTS: Record<StudioFlowScope, string> = {
  region: "regions",
  point: "points",
};

export function canonicalStudioFlowPagePath(serverId: string, pageId: string, nodeId?: string): string {
  const params = new URLSearchParams({ pageId });
  if (nodeId) params.set("nodeId", nodeId);
  return `${canonicalStudioPath(serverId, "flow")}?${params.toString()}`;
}

export function canonicalStudioScopedFlowPath(serverId: string, scope: StudioFlowScope, ownerKey: string): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/studio/${STUDIO_FLOW_SCOPE_SEGMENTS[scope]}/${encodeURIComponent(ownerKey)}/flow`;
}

/** The operator-facing World Map is intentionally outside Studio and keeps its shipped address. */
export function canonicalOperationalWorldPath(serverId: string): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/world`;
}

/** Converts Next App Router page queries into the platform URL type used by bounded parsers. */
export function studioPageSearchParams(values: StudioPageSearchParams): URLSearchParams {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "string") searchParams.append(key, value);
    else if (Array.isArray(value)) {
      for (const entry of value) searchParams.append(key, entry);
    }
  }
  return searchParams;
}

export function recognizedStudioSearchParams(searchParams: SearchParams): URLSearchParams {
  const recognized = new URLSearchParams();
  for (const [key, value] of searchParams.entries()) {
    if (
      RECOGNIZED_STUDIO_SEARCH_PARAMS.has(key) &&
      !recognized.has(key) &&
      value.length <= MAX_RECOGNIZED_STUDIO_SEARCH_PARAM_LENGTH
    ) {
      recognized.set(key, value);
    }
  }
  return recognized;
}

/** @public */
export function canonicalStudioScenarioPath(serverId: string, scenarioId: string): string {
  return `${canonicalStudioPath(serverId, "scenarios")}/${encodeURIComponent(scenarioId)}`;
}

/** @public */
export function canonicalStudioConversationPath(serverId: string, conversationId: string): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/studio/conversations/${encodeURIComponent(conversationId)}`;
}

/**
 * Builds the local post-login destination for a protected request. Studio links retain only
 * the bounded shared route state; every other path is returned unchanged.
 *
 * @public
 */
export function protectedLoginReturnPath(pathname: string, searchParams: SearchParams): string {
  const segments = pathname.split("/").filter(Boolean);
  const canonicalStudioRoute =
    segments[0] === "workspace" &&
    segments[1] === "servers" &&
    parseStudioServerId(segments[2]) !== null &&
    segments[3] === "studio";
  if (!canonicalStudioRoute) return pathname;

  const query = recognizedStudioSearchParams(searchParams).toString();
  return query ? `${pathname}?${query}` : pathname;
}
