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
const STUDIO_SERVER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Pick<URLSearchParams, "entries">;
export type StudioPageSearchParams = Record<
  string,
  string | string[] | undefined
>;

/** Accepts only the UUID identity carried by the dynamic server route segment. */
export function parseStudioServerId(value: unknown): string | null {
  return typeof value === "string" && STUDIO_SERVER_ID.test(value)
    ? value
    : null;
}

const LEGACY_STUDIO_DESTINATIONS: ReadonlyMap<string, StudioDestination> = new Map([
  ["studio", "map"],
  ["studio/home", "map"],
  ["items", "items"],
  ["economy", "economy"],
]);

export function canonicalPublishPath(serverId: string): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/publish`;
}

export function canonicalStudioPath(
  serverId: string,
  destination: StudioDestination,
): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/studio/${STUDIO_DESTINATIONS[destination]}`;
}

/** The NPC sheet accepts a roster key or the NPC reference carried by a map marker. */
export function npcSheetPath(
  serverId: string,
  worldKey: string,
  focus: string | { pageId: string; subjectNodeId?: string },
): string {
  const resourceKey = typeof focus === "string"
    ? focus
    : focus.subjectNodeId
      ? `node:${focus.subjectNodeId}`
      : `page:${focus.pageId}`;
  return `${canonicalStudioPath(serverId, "npcs")}?world=${encodeURIComponent(worldKey)}&focus=${encodeURIComponent(resourceKey)}`;
}

export function canonicalStudioScenarioPath(
  serverId: string,
  scenarioId: string,
): string {
  return `${canonicalStudioPath(serverId, "scenarios")}/${encodeURIComponent(scenarioId)}`;
}

export function canonicalStudioConversationPath(
  serverId: string,
  conversationId: string,
): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/studio/conversations/${encodeURIComponent(conversationId)}`;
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

export function canonicalStudioScopedFlowPath(
  serverId: string,
  scope: StudioFlowScope,
  ownerKey: string,
): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/studio/${STUDIO_FLOW_SCOPE_SEGMENTS[scope]}/${encodeURIComponent(ownerKey)}/flow`;
}

/** The operator-facing World Map is intentionally outside Studio and keeps its shipped address. */
export function canonicalOperationalWorldPath(serverId: string): string {
  return `/workspace/servers/${encodeURIComponent(serverId)}/world`;
}

/** Converts Next App Router page queries into the platform URL type used by bounded parsers. */
export function studioPageSearchParams(
  values: StudioPageSearchParams,
): URLSearchParams {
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

/**
 * Resolves only retired Studio addresses. Canonical paths return null so callers can redirect once.
 */
export function legacyStudioRedirect(
  pathname: string,
  searchParams: SearchParams,
): { pathname: string; search: string } | null {
  const segments = pathname.split("/").filter(Boolean);
  if (
    segments[0] !== "workspace" ||
    segments[1] !== "servers" ||
    !parseStudioServerId(segments[2])
  ) {
    return null;
  }

  const legacyPath = segments.slice(3).join("/");
  if (legacyPath === "studio/publish") {
    return { pathname: canonicalPublishPath(segments[2]), search: "" };
  }

  const destination = LEGACY_STUDIO_DESTINATIONS.get(legacyPath);
  if (!destination) return null;

  let recognized = recognizedStudioSearchParams(searchParams);
  if (destination === "map" && recognized.has("worldKey")) {
    const canonical = new URLSearchParams();
    const world = recognized.get("world") ?? recognized.get("worldKey");
    if (world) canonical.set("world", world);
    for (const [key, value] of recognized.entries()) {
      if (key !== "world" && key !== "worldKey") canonical.set(key, value);
    }
    recognized = canonical;
  }
  const query = recognized.toString();
  return {
    pathname: canonicalStudioPath(segments[2], destination),
    search: query ? `?${query}` : "",
  };
}

/**
 * Builds the local post-login destination for a protected request. Studio links retain only
 * the bounded shared route state; retired links are canonicalized before they enter `from`.
 */
export function protectedLoginReturnPath(
  pathname: string,
  searchParams: SearchParams,
): string {
  const legacy = legacyStudioRedirect(pathname, searchParams);
  if (legacy) return `${legacy.pathname}${legacy.search}`;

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
