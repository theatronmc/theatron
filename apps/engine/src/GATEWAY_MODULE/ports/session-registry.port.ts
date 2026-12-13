import type {
  DiagnosticsBackup,
  DiagnosticsBackupsList,
  DiagnosticsBackupsRequest,
  DiagnosticsChangePreview,
  DiagnosticsChangePreviewRequest,
  DiagnosticsFileContent,
  DiagnosticsFileRequest,
  DiagnosticsFilesPage,
  DiagnosticsFilesRequest,
  DiagnosticsFilesResult,
  DiagnosticsLogRequest,
  DiagnosticsLogResult,
  DiagnosticsLogSnapshot,
  DiagnosticsUnavailable,
  DiagnosticsUnavailableReason,
  GatewayFrame,
  MapManifest,
  MapTile,
  MapViewportComplete,
  MapViewportRejected,
  MapViewportRequest,
  MapViewportStart,
  MapViewportTileChunk,
  NpcPosition,
  PlayerInventory,
  PlayerPosition,
  PlaceholderSuggestionsPage,
  PlaceholderSuggestionsRequest,
  RegionCatalogSnapshot,
  RegionCatalogUnavailable,
  WorldCatalog,
} from "@apeyron-engineering/shared-types";

/**
 * A live link, as the registry knows it. Everything here is DERIVED state: lose the whole
 * registry and the worst outcome is that every server reads offline until its next
 * heartbeat. Nothing durable may live here — that is what `server_sessions` is for.
 */
export interface LinkSession {
  serverId: string;
  tenantId: string;
  /** Installation Identity that proved this socket. Diagnostic, never a routing key. */
  installationId: string;
  /** Unique within `nodeId`. Identifies one socket, so a reconnect cannot evict its successor. */
  connectionId: string;
  /**
   * Which engine replica physically holds the socket.
   *
   * Meaningless with one replica and load-bearing with two: `DispatchBus` routes on it.
   * It is in the port from day one precisely because retrofitting an identity onto a
   * registry that assumed a single process is the rewrite ADR-0018 exists to avoid.
   */
  nodeId: string;
  connectedAt: Date;
  lastHeartbeatAt: Date;
  pluginVersion?: string;
  pluginTarget?: string;
  minecraftVersion?: string;
  /**
   * Additive runtime capabilities declared in the authenticated `link.hello`. Volatile by
   * design: old jars simply omit them, and rollout decisions only need the live link.
   */
  runtimeCapabilities?: string[];
  /** Engine-authorized, volatile local-checkout authority. Never copied from hello directly. */
  localDevelopment?: boolean;
  moduleHealth?: import("@apeyron-engineering/shared-types").LinkHello["moduleHealth"];

  /**
   * PRESENCE, NOT TELEMETRY — and the distinction is the whole reason these are allowed
   * here.
   *
   * `link-gateway.server.ts` explains at `onHeartbeat` why the heartbeat's payload is not
   * PERSISTED: fleet telemetry is Track B1's, and it needs a schema, a retention policy and
   * a decision about what an operator may see. Writing rows "because the numbers are
   * already arriving" would take all three by accident.
   *
   * None of that applies to the last value held in a volatile registry. There is no table,
   * no history and no retention question: restart the process and these are gone, exactly
   * like `status: online` itself. What they buy is a dashboard that can answer "is anyone
   * playing right now" — the first question an operator asks, and one the product could not
   * answer at all while the number was decoded and dropped on the same line.
   *
   * `undefined` means the plugin has not reported one yet, which is not the same as zero.
   */
  onlinePlayers?: number;
  /** Paper's rolling 1-minute TPS. Optional in the frame, so optional here. */
  tps?: number;

  /**
   * The last reported player positions — PRESENCE, on exactly the same terms as
   * {@link onlinePlayers}: volatile, per-process, gone on restart, never a table. `undefined`
   * means the plugin has not reported a snapshot yet. This is what the operator's map renders.
   */
  positions?: PlayerPosition[];

  /**
   * The last reported LIVE NPC positions — PRESENCE on the same terms as {@link positions}
   * (volatile, per-process, gone on restart). Where the spawned Citizens characters actually
   * are right now, which the authored map cannot know. `undefined` until the plugin reports one.
   */
  npcPositions?: NpcPosition[];

  /** Bounded, connection-owned viewport assemblies. Never copied to disconnected state. */
  mapViewports?: Map<string, MapViewportAssembly>;
  /** Latest request per world; older generations may finish but can never become visible. */
  currentMapViewportByConsumer?: Map<string, string>;

  /** Complete provider-neutral world snapshot. Additive; legacy peers omit it. */
  worldCatalog?: WorldCatalog;
  /** Latest complete live provider Region snapshot; volatile and connection-owned. */
  regionCatalog?: RegionCatalogSnapshot;
  /** Expiry for the single completed response above; it is consumed exactly once. */
  regionCatalogExpiresAt?: number;
  /** The one bounded live-catalog request currently allowed to replace the snapshot. */
  regionCatalogRequest?: {
    requestId: string;
    world: string;
    knownRevision: string | null;
    expiresAt: number;
  };
  /** Explicit atomic refusal for the latest request; never represented as an empty catalog. */
  regionCatalogUnavailable?: RegionCatalogUnavailable;
  /** Expiry for the single completed refusal above; it is consumed exactly once. */
  regionCatalogUnavailableExpiresAt?: number;

  /**
   * The latest inventory snapshot the plugin pushed per player, keyed by player uuid — PRESENCE on
   * the same terms as {@link positions}: volatile, per-process, gone on restart, NEVER a table
   * (ADR-0030). Unlike positions this is pulled ON DEMAND: the readout dispatches a
   * `player.inventory.request` and the plugin pushes a `player.inventory` back here, latest-wins per
   * uuid. `undefined` until the first snapshot for any player arrives; a uuid absent from the map
   * means no snapshot has landed for that player yet.
   */
  inventories?: Map<string, PlayerInventory>;
  /** Connection-owned live PAPI page requests. Volatile and discarded on reconnect. */
  placeholderSuggestions?: Map<string, PlaceholderSuggestionsRequestState>;
  /**
   * Connection-owned Diagnostics Module reads (ADR-0129), keyed by `requestId`. Held for a few
   * seconds and never persisted; discarded with the session on reconnect.
   */
  diagnostics?: Map<string, DiagnosticsRequestState>;
}

/** One diagnostic read the engine asked a server for, exactly as it was sent. */
export type DiagnosticsRequestSlot =
  | { kind: "log"; request: DiagnosticsLogRequest }
  | { kind: "files"; request: DiagnosticsFilesRequest }
  | { kind: "file"; request: DiagnosticsFileRequest }
  | { kind: "backups"; request: DiagnosticsBackupsRequest }
  | { kind: "preview"; request: DiagnosticsChangePreviewRequest };

export type DiagnosticsFileContentResult = Omit<DiagnosticsFileContent, "requestId">;
export type DiagnosticsChangePreviewResult = Omit<DiagnosticsChangePreview, "requestId">;
export interface DiagnosticsBackupsResult {
  path: string;
  backups: DiagnosticsBackup[];
}

export type DiagnosticsSlotState =
  | { status: "pending" }
  | { status: "ready"; kind: "log"; result: DiagnosticsLogResult }
  | { status: "ready"; kind: "files"; result: DiagnosticsFilesResult }
  | { status: "ready"; kind: "file"; result: DiagnosticsFileContentResult }
  | { status: "ready"; kind: "backups"; result: DiagnosticsBackupsResult }
  | { status: "ready"; kind: "preview"; result: DiagnosticsChangePreviewResult }
  | { status: "unavailable"; reason: DiagnosticsUnavailableReason | "timeout" };

export interface DiagnosticsRequestState {
  slot: DiagnosticsRequestSlot;
  /** Reply deadline: a request still pending past it reads as `timeout`. */
  expiresAt: number;
  result?: Exclude<DiagnosticsSlotState, { status: "pending" }>;
}

export interface PlaceholderSuggestionsRequestState {
  request: PlaceholderSuggestionsRequest;
  expiresAt: number;
  result?: PlaceholderSuggestionsPage | "unavailable";
}

export interface MapViewportAssembly {
  request: MapViewportRequest;
  /** Fixed when the Engine dispatches this assembly; polling only renews the plugin lease. */
  assemblyDeadlineAt: number | null;
  /** Monotonic only within one request; keeps a later build separate from an unconsumed result. */
  buildingSnapshotId: number;
  completedSnapshotId?: number;
  expiresAt: number;
  lastRenewedAt: number;
  manifest?: MapManifest;
  expectedTiles?: number;
  chunks: Map<number, MapTile>;
  encodedBytes: number;
  completed?: { manifest: MapManifest; tiles: MapTile[] };
  failure?: "expired" | "rejected";
}

/** What a heartbeat carries beyond its own liveness. See {@link LinkSession.onlinePlayers}. */
export interface LinkMetrics {
  onlinePlayers?: number;
  tps?: number;
  moduleHealth?: import("@apeyron-engineering/shared-types").LinkHello["moduleHealth"];
}

export const SESSION_REGISTRY = Symbol("SESSION_REGISTRY");

/**
 * Who is connected right now (ADR-0018).
 *
 * ## Every method is async, and that is the point
 *
 * With the in-memory adapter none of these need to be — a `Map` answers synchronously.
 * They are async anyway because the Redis adapter cannot be, and a port whose signatures
 * only fit the adapter you have today is not a port. The cost of the promise is nothing;
 * the cost of discovering at replica two that forty call sites are synchronous is a
 * refactor across the whole module.
 *
 * ## Registration is last-writer-wins, de-registration is not
 *
 * `register` replaces any existing entry for the server: a reconnecting plugin is the
 * same server and the newer socket is the real one. `unregister` takes the
 * `connectionId` and removes ONLY if it still owns the entry, because a socket's close
 * can be processed after its own replacement has connected — de-registering by
 * `serverId` alone makes a live server read as offline. `MINECRAFT_MODULE` shipped that
 * exact bug and its README documents the fix; it is re-stated here so the next adapter
 * does not reintroduce it.
 */
export interface SessionRegistry {
  /** Replaces any existing entry for this server. Returns the entry it displaced, if any. */
  register(session: LinkSession): Promise<LinkSession | null>;

  /** Removes the entry only if `connectionId` still owns it. Returns whether it did. */
  unregister(serverId: string, connectionId: string): Promise<boolean>;

  /**
   * Refreshes `lastHeartbeatAt`, only if `connectionId` still owns the entry.
   *
   * `metrics` MERGES: an absent field leaves the previous value alone rather than clearing
   * it. A plugin build that stops sending `tps` should make the number stale, not make the
   * dashboard flicker between a value and a dash on alternate heartbeats.
   */
  touch(
    serverId: string,
    connectionId: string,
    metrics?: LinkMetrics,
  ): Promise<boolean>;

  /**
   * Replace the reported player positions, only if `connectionId` still owns the entry.
   *
   * Kept separate from {@link touch} on purpose: positions arrive on their own short-interval
   * frame, and folding them into `touch` would either reset `lastHeartbeatAt` on every position
   * tick (making the heartbeat deadline meaningless) or make `touch`'s contract ambiguous. This
   * updates presence data and nothing about liveness.
   */
  setPositions(
    serverId: string,
    connectionId: string,
    positions: PlayerPosition[],
  ): Promise<boolean>;

  /**
   * Replace the reported LIVE NPC positions, only if `connectionId` still owns the entry. Same
   * contract as {@link setPositions}: presence, nothing about liveness, a full replace.
   */
  setNpcPositions(
    serverId: string,
    connectionId: string,
    npcPositions: NpcPosition[],
  ): Promise<boolean>;

  /** Register a request if it is new and supersede the previous request for its world. */
  requestMapViewport(
    serverId: string,
    connectionId: string,
    request: MapViewportRequest,
  ): Promise<"created" | "renew" | "existing" | "rejected">;

  startMapViewport(
    serverId: string,
    connectionId: string,
    start: MapViewportStart,
  ): Promise<boolean>;

  putMapViewportTile(
    serverId: string,
    connectionId: string,
    chunk: MapViewportTileChunk,
  ): Promise<boolean>;

  completeMapViewport(
    serverId: string,
    connectionId: string,
    complete: MapViewportComplete,
  ): Promise<boolean>;

  rejectMapViewport(
    serverId: string,
    connectionId: string,
    rejected: MapViewportRejected,
  ): Promise<boolean>;

  /** Return one completed response and immediately release its retained terrain bytes. */
  consumeMapViewport(
    serverId: string,
    worldKey: string,
    requestId: string,
  ): Promise<
    | { status: "ready"; manifest: MapManifest; tiles: MapTile[] }
    | { status: "pending" | "expired" | "rejected" }
    | null
  >;

  /** Replace the complete World Catalog snapshot without changing link liveness. */
  setWorldCatalog(
    serverId: string,
    connectionId: string,
    catalog: WorldCatalog,
  ): Promise<boolean>;

  setRegionCatalog(
    serverId: string,
    connectionId: string,
    catalog: RegionCatalogSnapshot,
  ): Promise<boolean>;

  setRegionCatalogUnavailable(
    serverId: string,
    connectionId: string,
    unavailable: RegionCatalogUnavailable,
  ): Promise<boolean>;

  settleRegionCatalogNotModified(
    serverId: string,
    connectionId: string,
    unchanged: import("@apeyron-engineering/shared-types").RegionCatalogNotModified,
  ): Promise<boolean>;

  consumeRegionCatalog(
    serverId: string,
    connectionId: string,
    world: string,
  ): Promise<{ snapshot: RegionCatalogSnapshot | null; unavailable: RegionCatalogUnavailable | null }>;

  requestRegionCatalog(
    serverId: string,
    connectionId: string,
    request: { requestId: string; world: string; knownRevision: string | null; force: boolean },
  ): Promise<boolean>;

  /**
   * Store the latest inventory snapshot for one player, only if `connectionId` still owns the entry.
   * Latest-wins per uuid (see {@link LinkSession.inventories}): a fresher pull replaces the previous
   * snapshot for that player, leaving other players' snapshots untouched. Presence data pulled on
   * demand, nothing about liveness (see {@link setPositions}).
   */
  setInventory(
    serverId: string,
    connectionId: string,
    uuid: string,
    inventory: PlayerInventory,
  ): Promise<boolean>;

  /**
   * The latest inventory snapshot held for one player on one server, or `null` when none has landed
   * yet (or the server is offline). Read by the on-demand readout after it has dispatched the request.
   */
  getInventory(serverId: string, uuid: string): Promise<PlayerInventory | null>;

  requestPlaceholderSuggestions(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<"created" | "existing" | "rejected">;

  getPlaceholderSuggestions(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<PlaceholderSuggestionsPage | "pending" | "unavailable" | null>;

  setPlaceholderSuggestionsPage(
    serverId: string,
    connectionId: string,
    page: PlaceholderSuggestionsPage,
  ): Promise<boolean>;

  setPlaceholderSuggestionsUnavailable(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<boolean>;

  /**
   * Register one diagnostic read for the live connection (ADR-0129). `created` means the caller
   * must publish the request frame; `existing` means it already went out (same `requestId`, same
   * parameters). `rejected` is a stale connection or a `requestId` reused with other parameters;
   * `full` is a server already holding the maximum number of unanswered reads.
   */
  requestDiagnostics(
    serverId: string,
    connectionId: string,
    slot: DiagnosticsRequestSlot,
  ): Promise<"created" | "existing" | "rejected" | "full">;

  /** Current state of one diagnostic read; `null` when unknown to this connection. */
  getDiagnostics(
    serverId: string,
    connectionId: string,
    requestId: string,
  ): Promise<DiagnosticsSlotState | null>;

  setDiagnosticsLogSnapshot(
    serverId: string,
    connectionId: string,
    snapshot: DiagnosticsLogSnapshot,
  ): Promise<boolean>;

  setDiagnosticsFilesPage(
    serverId: string,
    connectionId: string,
    page: DiagnosticsFilesPage,
  ): Promise<boolean>;

  setDiagnosticsFileContent(
    serverId: string,
    connectionId: string,
    content: DiagnosticsFileContent,
  ): Promise<boolean>;

  setDiagnosticsBackupsList(
    serverId: string,
    connectionId: string,
    list: DiagnosticsBackupsList,
  ): Promise<boolean>;

  setDiagnosticsChangePreview(
    serverId: string,
    connectionId: string,
    preview: DiagnosticsChangePreview,
  ): Promise<boolean>;

  setDiagnosticsUnavailable(
    serverId: string,
    connectionId: string,
    unavailable: DiagnosticsUnavailable,
  ): Promise<boolean>;

  get(serverId: string): Promise<LinkSession | null>;

  /** Live sessions for one tenant. Never unscoped — a cross-tenant list has no caller. */
  listByTenant(tenantId: string): Promise<LinkSession[]>;

  /**
   * EVERY live session this registry knows, across all tenants.
   *
   * The one platform-wide read, and it has exactly one caller: the publish push (ADR-0039),
   * which must consider the whole connected fleet to pick the servers a new release is for.
   * That is a legitimate cross-tenant sweep — the targeting is a platform operation over the
   * catalog, not a tenant reading another tenant's servers — but it is the ONLY one, so it is
   * named distinctly from {@link listByTenant} rather than making the scoped list optional.
   *
   * Single-pod only, like the rest of this adapter: with Redis it returns this replica's
   * sessions and the cross-pod fan-out rides the same seam (ADR-0018, unwritten).
   */
  listAll(): Promise<LinkSession[]>;

  /**
   * Presence for many servers at once, as a set of the ids that are online.
   *
   * A list endpoint renders a page of servers, and the per-id form would make that N
   * round-trips to Redis. The bulk shape exists so the obvious loop is not the only
   * option available.
   */
  onlineAmong(serverIds: string[]): Promise<Set<string>>;

  /**
   * The live SESSIONS for many servers at once, keyed by server id. Absent key = offline.
   *
   * `onlineAmong` answers a boolean per server and that was enough while link state was
   * three words and a timestamp. A dashboard that shows player counts needs the session
   * itself, and fetching it per server would reintroduce exactly the fan-out `onlineAmong`
   * was added to avoid. Both stay: a caller that only needs presence should not pay for
   * payloads it will not read.
   */
  sessionsAmong(serverIds: string[]): Promise<Map<string, LinkSession>>;
}

export const DISPATCH_BUS = Symbol("DISPATCH_BUS");

/**
 * Send a frame to a server's live socket, wherever in the fleet that socket is (ADR-0018).
 *
 * The in-memory adapter hands the frame straight to the local delivery function. The
 * Redis adapter publishes to a channel keyed by the owning `nodeId` and the replica
 * holding the socket delivers it. **Callers see no difference** — which is the whole
 * reason this is a port and not a method on the WebSocket server.
 *
 * Sprint 01 has no dispatch traffic: nothing is sent to a plugin yet beyond the link
 * lifecycle. It exists now because sprint 02 (scenario deploy) and Track B1 (control
 * intents) both need it, and because "two replicas, one server" is a definition-of-done
 * item for THIS sprint — a seam added after the fact would be a seam nobody tested.
 */
export interface DispatchBus {
  /**
   * Deliver to one server. Resolves `false` when the server holds no live session
   * anywhere in the fleet — a normal outcome for an offline server, not an error.
   */
  publish(serverId: string, frame: GatewayFrame): Promise<boolean>;

  /**
   * Register how THIS replica delivers a frame to a socket it owns. Called once by the
   * WebSocket server at boot; the adapter invokes it for frames that land here.
   */
  onLocalDelivery(
    handler: (serverId: string, frame: GatewayFrame) => Promise<boolean>,
  ): void;
}
