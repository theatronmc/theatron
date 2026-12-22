export function aggregateKeys(name: string) {
  const all = [name] as const;
  const lists = () => [...all, "list"] as const;
  // `object`, not `Record<string, unknown>`: the callers pass typed param objects
  // (`ListQuery`, `{ serverId }`), and an interface without an index signature is not
  // assignable to that Record. The key only needs something structurally hashable.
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
    // One page of a tenant's members; `params` carries the optional `tenantId` of a platform operator.
    members: (params?: object) => [...tenants.all, "members", params ?? {}] as const,
    // The display name of one tenant, resolved from the directory for the platform-admin banner.
    name: (tenantId: string | null) => [...tenants.all, "name", tenantId] as const,
  },
  // The signed-in account (`/auth/*`): its profile, read by the settings page and the shell avatar.
  account: {
    all: ["account"] as const,
    profile: () => ["account", "profile"] as const,
  },
  servers: aggregateKeys("servers"),
  // Deliberately its own aggregate rather than part of `servers`: link state is live and
  // refetches on an interval, while the server list is stable. Sharing a key would make
  // every poll invalidate the whole server table.
  serverLinks: {
    ...serverLinks,
    // One server's link state plus its session history, under the fleet list's key.
    link: (serverId: string) => [...serverLinks.list(), serverId] as const,
    // The self-tenant server list ordered by live presence (`/server-links/fleet`).
    fleet: (params?: object) => [...serverLinks.all, "servers", params] as const,
  },
  // The plugin download catalogue: platform-global, the same answer for every tenant.
  pluginReleases: {
    all: pluginReleases,
    minecraftVersions: () => [...pluginReleases, "minecraft-versions"] as const,
    latest: () => [...pluginReleases, "latest"] as const,
    versions: (query: object) => [...pluginReleases, "versions", query] as const,
  },
  // One server's plugin state (installed vs latest), per server and the tenant an operator acts on.
  serverPlugin: {
    all: ["server-plugin"] as const,
    detail: (serverId: string | undefined, tenantId: string | undefined) =>
      ["server-plugin", serverId, tenantId] as const,
  },
  // Live player positions — its own aggregate because it polls on a short interval; sharing a
  // key with the stable server list would make every poll invalidate that list.
  positions: aggregateKeys("positions"),
  livePlayers: {
    list: (serverId: string, params: object) => ["live-players", serverId, "list", params] as const,
    detail: (serverId: string, key: string) => ["live-players", serverId, "detail", key] as const,
  },
  // Live NPC positions — its own aggregate, same short-poll reasoning as `positions`.
  npcPositions: aggregateKeys("npc-positions"),
  // Live viewport requests are connection-bound and must not invalidate the server list.
  map: {
    all: ["server-map"] as const,
    viewport: (
      serverId: string,
      worldKey: string,
      liveConnectionToken: string,
      requestId: string,
    ) =>
      [
        "server-map",
        "viewport",
        serverId,
        worldKey,
        liveConnectionToken,
        requestId,
      ] as const,
  },
  worldCatalog: aggregateKeys("server-world-catalog"),
  placeholderSuggestions: {
    page: (
      serverId: string,
      liveConnectionToken: string,
      requestId: string,
      search: string,
    ) => [
      "placeholder-suggestions",
      serverId,
      liveConnectionToken,
      requestId,
      search,
    ] as const,
  },
  // Avatar heads stay stable for a server session.
  heads: {
    detail: (serverId: string, key: string) =>
      ["player-head", serverId, key] as const,
  },
  // Inventory queries are independent of server-list invalidation.
  inventory: {
    detail: (serverId: string, uuid: string) =>
      ["player-inventory", serverId, uuid] as const,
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
    // The paged publication history of one server, under that server's review.
    history: (serverId: string) => [...publicationReview.detail(serverId), "history"] as const,
  },
  // A server's authoring composition and everything read from it. These keys never shared an
  // aggregate (`composition-*`, `focused-authoring`, `server-composition`, `server-item-refs`), so
  // each family keeps its own prefix and a write names the ones it touches (authoring-kernel).
  composition: {
    server: (serverId: string) => ["server-composition", serverId] as const,
    components: (compositionId: string) => ["composition-components", compositionId] as const,
    placements: compositionPlacements,
    // Cursor-paginated placement pickers, under the composition's placements.
    placementPage: (
      compositionId: string,
      kind: string,
      selectedKey: string,
      search: string,
      limit: number,
    ) => [...compositionPlacements(compositionId), "page", kind, selectedKey, search, limit] as const,
    // Every composition's aggregate snapshot, and one composition's.
    snapshots: () => ["composition-authoring-snapshot"] as const,
    snapshot: (compositionId: string) => ["composition-authoring-snapshot", compositionId] as const,
    itemRefs: (serverId: string | undefined) => ["server-item-refs", serverId] as const,
    // The focused projections (one screen each); `root` spans every composition.
    focused: {
      root: ["focused-authoring"] as const,
      all: focusedAuthoring,
      conversation: (compositionId: string, conversationId: string) =>
        [...focusedAuthoring(compositionId), "conversation", conversationId] as const,
      conversationContext: (compositionId: string) =>
        [...focusedAuthoring(compositionId), "conversation-context"] as const,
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
      // The type filter joins the key only when one is set, as the key always did.
      flowVariables: (compositionId: string, search: string, cursor: string | null, type: string) =>
        [...focusedAuthoring(compositionId), "flow-variables", search, cursor, ...(type ? [type] : [])] as const,
      flowVariable: (compositionId: string, variableId: string) =>
        [...focusedAuthoring(compositionId), "flow-variable", variableId] as const,
    },
  },
  // The live region catalogue of one world on one live connection.
  serverRegionCatalog: (serverId: string, worldKey: string | null, liveConnectionToken: string | null) =>
    ["server-region-catalog", serverId, worldKey, liveConnectionToken] as const,
  // One server's extension installation and catalog, per the tenant an operator acts on. The
  // resource lookups of a graph node sit beside them under their own `extension-resources` prefix.
  extensions: {
    flowPageCatalog: (
      tenantId: string | null, serverId: string | undefined, desiredDigest: string | null | undefined, reportedAt: string | null | undefined,
    ) => ["flow-page-extension-catalog", tenantId, serverId, desiredDigest, reportedAt] as const,
    server: extensionsOf,
    installation: (tenantId: string | null, serverId: string) =>
      [...extensionsOf(tenantId, serverId), "installation"] as const,
    catalog: (tenantId: string | null, serverId: string) => [...extensionsOf(tenantId, serverId), "catalog"] as const,
    savedPreview: (tenantId: string | null, serverId: string, generation: number) =>
      [...extensionsOf(tenantId, serverId), "saved-preview", generation] as const,
    resourceNames: (
      tenantId: string | null,
      serverId: string,
      kind: string,
      keys: readonly string[],
    ) => ["extension-resources", tenantId, serverId, "names", kind, keys] as const,
    resourceCatalog: (
      tenantId: string | null,
      serverId: string,
      kind: string,
      term: string,
      cursor: string | null,
    ) => ["extension-resources", tenantId, serverId, "catalog", kind, term, cursor] as const,
  },
  // The extension graph editor of one server: its composition, flow-graph pages, installation, node
  // catalogue (per lock digest) and the entries opened from it.
  extensionGraphs: {
    server: extensionGraphs,
    composition: (tenantId: string | null, serverId: string) =>
      [...extensionGraphs(tenantId, serverId), "composition"] as const,
    pages: (tenantId: string | null, serverId: string, compositionId?: string) =>
      [...extensionGraphs(tenantId, serverId), "pages", compositionId] as const,
    // The prefix of every pages query, whatever the composition.
    allPages: (tenantId: string | null, serverId: string) => [...extensionGraphs(tenantId, serverId), "pages"] as const,
    installation: (tenantId: string | null, serverId: string) =>
      [...extensionGraphs(tenantId, serverId), "installation"] as const,
    nodes: (tenantId: string | null, serverId: string, digest: string | undefined) =>
      [...extensionGraphs(tenantId, serverId), "nodes", digest] as const,
    entry: (tenantId: string | null, serverId: string, digest: string | undefined, entryId: string | undefined) =>
      [...extensionGraphs(tenantId, serverId), "entry", digest, entryId] as const,
  },
  // `detail` is the server's permission view; the keys below sit under `all` but not under
  // `detail`, so a write that refreshes the view leaves the catalogue and presets cached.
  permissions: {
    ...permissions,
    player: (serverId: string, uuid: string | undefined) =>
      [...permissions.all, serverId, "player", uuid ?? ""] as const,
    presets: (serverId: string) => [...permissions.all, serverId, "presets"] as const,
    catalog: (serverId: string, revision: string | null, mode: "browse" | "search", search = "") =>
      [
        ...permissions.all,
        serverId,
        "catalog",
        revision,
        mode,
        ...(mode === "search" ? [search.trim()] : []),
      ] as const,
  },
  resourcePackBuilds: aggregateKeys("resource-pack-builds"),
  coins: aggregateKeys("coins"),
  // The module palette (the n8n axis) — its own aggregate, tenant-agnostic and static.
  contentModules: aggregateKeys("content-modules"),
  customItems: aggregateKeys("custom-items"),
  // The Preset Skins catalog. The list pages and the single skins have always been two key
  // families (`preset-skins`, `preset-skin`); the values are kept so an invalidation hits what it did.
  presetSkins: {
    lists: () => ["preset-skins"] as const,
    list: (query: object) => ["preset-skins", query] as const,
    details: () => ["preset-skin"] as const,
    detail: (key: string | null) => ["preset-skin", key] as const,
    // The admin import batches the catalogue page polls; its own family, like the two above.
    importBatches: () => ["preset-skin-import-batches"] as const,
  },
  // The store's shelf, per workspace.
  store: {
    all: ["store"] as const,
    status: (tenantId: string | null) => ["store", tenantId, "status"] as const,
    shelf: (tenantId: string | null, query: object) => ["store", tenantId, "shelf", query] as const,
    kinds: (tenantId: string | null) => ["store", tenantId, "kinds"] as const,
    link: (tenantId: string | null) => ["store", tenantId, "link"] as const,
    order: (tenantId: string | null, sessionId: string) => ["store", tenantId, "order", sessionId] as const,
    library: (tenantId: string | null) => ["store", tenantId, "library"] as const,
  },
  // A tenant asset's bytes, per tenant and content hash. `hash` is nullable because the hook keys
  // before a hash is known (the query is then disabled).
  authoringAsset: {
    content: (tenantId: string | null, hash: string | null | undefined) =>
      ["authoring-asset-content", tenantId, hash] as const,
    json: (tenantId: string | null, hash: string | null | undefined) =>
      ["authoring-asset-json", tenantId, hash] as const,
  },
};
