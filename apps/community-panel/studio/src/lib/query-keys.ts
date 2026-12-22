export function aggregateKeys(name: string) {
  const all = [name] as const;
  const lists = () => [...all, "list"] as const;
  const list = (params?: object) => [...lists(), params ?? {}] as const;
  const details = () => [...all, "detail"] as const;
  const detail = (id: string) => [...details(), id] as const;
  return { all, lists, list, details, detail };
}

const tenants = aggregateKeys("tenants");
const serverLinks = aggregateKeys("server-links");
const permissions = aggregateKeys("permissions");
const pluginReleases = ["plugin-releases"] as const;
const publicationReview = aggregateKeys("publication-review");
const compositionPlacements = (compositionId: string) => ["composition-placements", compositionId] as const;
const focusedAuthoring = (compositionId: string) => ["focused-authoring", compositionId] as const;
const extensionGraphs = (tenantId: string | null, serverId: string) =>
  ["extension-graphs", tenantId, serverId] as const;
const extensionsOf = (tenantId: string | null, serverId: string) => ["extensions", tenantId, serverId] as const;

export const queryKeys = {
  workspacePolicy: {
    all: ["workspace-policy"] as const,
    detail: (userId: string | undefined, mode: string, tenantId: string | null) =>
      ["workspace-policy", userId, mode, tenantId] as const,
  },
  tenants: {
    ...tenants,
    members: (params?: object) => [...tenants.all, "members", params ?? {}] as const,
    name: (tenantId: string | null) => [...tenants.all, "name", tenantId] as const,
  },
  account: {
    all: ["account"] as const,
    profile: () => ["account", "profile"] as const,
  },
  servers: aggregateKeys("servers"),
  serverLinks: {
    ...serverLinks,
    link: (serverId: string) => [...serverLinks.list(), serverId] as const,
    fleet: (params?: object) => [...serverLinks.all, "servers", params] as const,
  },
  pluginReleases: {
    all: pluginReleases,
    minecraftVersions: () => [...pluginReleases, "minecraft-versions"] as const,
    latest: () => [...pluginReleases, "latest"] as const,
    versions: (query: object) => [...pluginReleases, "versions", query] as const,
  },
  serverPlugin: {
    all: ["server-plugin"] as const,
    detail: (serverId: string | undefined, tenantId: string | undefined) =>
      ["server-plugin", serverId, tenantId] as const,
  },
  positions: aggregateKeys("positions"),
  livePlayers: {
    list: (serverId: string, params: object) => ["live-players", serverId, "list", params] as const,
    detail: (serverId: string, key: string) => ["live-players", serverId, "detail", key] as const,
  },
  npcPositions: aggregateKeys("npc-positions"),
  map: {
    all: ["server-map"] as const,
    viewport: (serverId: string, worldKey: string, liveConnectionToken: string, viewport: object | null) =>
      ["server-map", "viewport", serverId, worldKey, liveConnectionToken, viewport] as const,
  },
  worldCatalog: aggregateKeys("server-world-catalog"),
  placeholderSuggestions: {
    page: (serverId: string, liveConnectionToken: string, requestId: string, search: string) =>
      ["placeholder-suggestions", serverId, liveConnectionToken, requestId, search] as const,
  },
  heads: {
    detail: (serverId: string, key: string, name: string) => ["player-head", serverId, key, name] as const,
  },
  inventory: {
    detail: (serverId: string, uuid: string) => ["player-inventory", serverId, uuid] as const,
  },
  gestureClips: {
    all: ["gesture-clips"] as const,
    detail: (userId: string | undefined, mode: string, tenantId: string | null) =>
      ["gesture-clips", userId, mode, tenantId] as const,
  },
  library: aggregateKeys("library"),
  npcCapabilities: aggregateKeys("npc-capabilities"),
  runtimePublish: aggregateKeys("runtime-publish"),
  publicationReview: {
    ...publicationReview,
    history: (serverId: string) => [...publicationReview.detail(serverId), "history"] as const,
  },
  composition: {
    server: (serverId: string) => ["server-composition", serverId] as const,
    components: (compositionId: string) => ["composition-components", compositionId] as const,
    placements: compositionPlacements,
    placementPage: (compositionId: string, kind: string, selectedKey: string, search: string, limit: number) =>
      [...compositionPlacements(compositionId), "page", kind, selectedKey, search, limit] as const,
    snapshots: () => ["composition-authoring-snapshot"] as const,
    snapshot: (compositionId: string) => ["composition-authoring-snapshot", compositionId] as const,
    itemRefs: (serverId: string | undefined) => ["server-item-refs", serverId] as const,
    focused: {
      root: ["focused-authoring"] as const,
      all: focusedAuthoring,
      conversation: (compositionId: string, conversationId: string) =>
        [...focusedAuthoring(compositionId), "conversation", conversationId] as const,
      conversationContext: (compositionId: string, worldKey: string) =>
        [...focusedAuthoring(compositionId), "conversation-context", worldKey] as const,
      npcProfile: (compositionId: string, worldKey: string, resourceKey: string) =>
        [...focusedAuthoring(compositionId), "npc-profile", worldKey, resourceKey] as const,
      scopedFlow: (compositionId: string, ownerHandle: string, query: string) =>
        [...focusedAuthoring(compositionId), "scoped-flow", ownerHandle, query] as const,
      flowQuests: (compositionId: string, mode: "guided" | "full") =>
        [...focusedAuthoring(compositionId), "flow-quests", mode] as const,
      flowBook: (compositionId: string, pageId: string) =>
        [...focusedAuthoring(compositionId), "flow-book", pageId] as const,
      flowBookNavigation: (compositionId: string) =>
        [...focusedAuthoring(compositionId), "flow-book-navigation"] as const,
      npcPages: (compositionId: string) => [...focusedAuthoring(compositionId), "npc-pages"] as const,
      flowVariables: (compositionId: string, search: string, cursor: string | null, type: string) =>
        [...focusedAuthoring(compositionId), "flow-variables", search, cursor, ...(type ? [type] : [])] as const,
      flowVariable: (compositionId: string, variableId: string) =>
        [...focusedAuthoring(compositionId), "flow-variable", variableId] as const,
    },
  },
  serverRegionCatalog: (serverId: string, worldKey: string | null, liveConnectionToken: string | null) =>
    ["server-region-catalog", serverId, worldKey, liveConnectionToken] as const,
  extensions: {
    flowPageCatalog: (
      tenantId: string | null,
      serverId: string | undefined,
      desiredDigest: string | null | undefined,
      reportedAt: string | null | undefined,
    ) => ["flow-page-extension-catalog", tenantId, serverId, desiredDigest, reportedAt] as const,
    server: extensionsOf,
    installation: (tenantId: string | null, serverId: string) =>
      [...extensionsOf(tenantId, serverId), "installation"] as const,
    catalog: (tenantId: string | null, serverId: string) => [...extensionsOf(tenantId, serverId), "catalog"] as const,
    savedPreview: (tenantId: string | null, serverId: string, generation: number) =>
      [...extensionsOf(tenantId, serverId), "saved-preview", generation] as const,
    resourceNames: (tenantId: string | null, serverId: string, kind: string, keys: readonly string[]) =>
      ["extension-resources", tenantId, serverId, "names", kind, keys] as const,
    resourceCatalog: (tenantId: string | null, serverId: string, kind: string, term: string, cursor: string | null) =>
      ["extension-resources", tenantId, serverId, "catalog", kind, term, cursor] as const,
  },
  extensionGraphs: {
    server: extensionGraphs,
    composition: (tenantId: string | null, serverId: string) =>
      [...extensionGraphs(tenantId, serverId), "composition"] as const,
    pages: (tenantId: string | null, serverId: string, compositionId?: string) =>
      [...extensionGraphs(tenantId, serverId), "pages", compositionId] as const,
    allPages: (tenantId: string | null, serverId: string) => [...extensionGraphs(tenantId, serverId), "pages"] as const,
    installation: (tenantId: string | null, serverId: string) =>
      [...extensionGraphs(tenantId, serverId), "installation"] as const,
    nodes: (tenantId: string | null, serverId: string, digest: string | undefined) =>
      [...extensionGraphs(tenantId, serverId), "nodes", digest] as const,
    entry: (tenantId: string | null, serverId: string, digest: string | undefined, entryId: string | undefined) =>
      [...extensionGraphs(tenantId, serverId), "entry", digest, entryId] as const,
  },
  permissions: {
    ...permissions,
    player: (serverId: string, uuid: string | undefined) =>
      [...permissions.all, serverId, "player", uuid ?? ""] as const,
    presets: (serverId: string) => [...permissions.all, serverId, "presets"] as const,
    catalog: (serverId: string, revision: string | null, mode: "browse" | "search", search = "") =>
      [...permissions.all, serverId, "catalog", revision, mode, ...(mode === "search" ? [search.trim()] : [])] as const,
  },
  resourcePackBuilds: aggregateKeys("resource-pack-builds"),
  coins: aggregateKeys("coins"),
  contentModules: aggregateKeys("content-modules"),
  customItems: aggregateKeys("custom-items"),
  presetSkins: {
    lists: () => ["preset-skins"] as const,
    list: (query: object) => ["preset-skins", query] as const,
    details: () => ["preset-skin"] as const,
    detail: (key: string | null) => ["preset-skin", key] as const,
    importBatches: () => ["preset-skin-import-batches"] as const,
  },
  store: {
    all: ["store"] as const,
    status: (tenantId: string | null) => ["store", tenantId, "status"] as const,
    shelf: (tenantId: string | null, query: object) => ["store", tenantId, "shelf", query] as const,
    kinds: (tenantId: string | null) => ["store", tenantId, "kinds"] as const,
    link: (tenantId: string | null) => ["store", tenantId, "link"] as const,
    order: (tenantId: string | null, sessionId: string) => ["store", tenantId, "order", sessionId] as const,
    library: (tenantId: string | null) => ["store", tenantId, "library"] as const,
  },
  authoringAsset: {
    content: (tenantId: string | null, hash: string | null | undefined) =>
      ["authoring-asset-content", tenantId, hash] as const,
    json: (tenantId: string | null, hash: string | null | undefined) =>
      ["authoring-asset-json", tenantId, hash] as const,
  },
};
