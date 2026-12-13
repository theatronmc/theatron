import { createHash } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import type {
  DiagnosticsBackupsList,
  DiagnosticsChangePreview,
  DiagnosticsFileContent,
  DiagnosticsFilesPage,
  DiagnosticsLogSnapshot,
  DiagnosticsUnavailable,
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
  WorldCatalog,
} from "@apeyron-engineering/shared-types";
import type {
  DiagnosticsRequestSlot,
  DiagnosticsRequestState,
  DiagnosticsSlotState,
  DispatchBus,
  LinkMetrics,
  LinkSession,
  MapViewportAssembly,
  SessionRegistry,
} from "../ports/session-registry.port.ts";

/**
 * How many distinct players' inventory snapshots one link keeps at once. On-demand pulls (the
 * moderation modal) can touch many players over a long session; past this cap the least-recently
 * pulled is evicted, so the map stays bounded like the online-count presence maps beside it. A
 * re-pull is one dispatch away, so an evicted snapshot costs nothing but a poll.
 */
const MAX_INVENTORIES_PER_SESSION = 64;

const MAX_VIEWPORT_TILES = 256;
const MAX_ACTIVE_VIEWPORTS_PER_SESSION = 16;
/** Matches the plugin's 2 MiB UTF-8 batch cap after JSON-envelope headroom. */
const MAX_VIEWPORT_ENCODED_BYTES = 1_800_000;
const MAX_VIEWPORT_TILE_ENCODED_BYTES = 192 * 1024;
const VIEWPORT_PENDING_TTL_MS = 15_000;
const VIEWPORT_FAILURE_TTL_MS = 15_000;
const VIEWPORT_RENEW_INTERVAL_MS = 1_000;
const VIEWPORT_ASSEMBLY_DEADLINE_MS = 30_000;
const REGION_CATALOG_REQUEST_TTL_MS = 20_000;
const REGION_CATALOG_RESPONSE_TTL_MS = 20_000;
const PLACEHOLDER_SUGGESTIONS_TTL_MS = 5_000;
/** How long a diagnostic read may stay unanswered before it reads `timeout` (ADR-0129). */
const DIAGNOSTICS_TTL_MS = 30_000;
/** A settled or timed-out read stays readable this long past its deadline, then is dropped. */
const DIAGNOSTICS_RETENTION_MS = 30_000;
/**
 * Unanswered reads one link may hold. The module answers a second read of the same kind `busy`,
 * so more than a handful in flight is a client looping, not support clicking.
 */
const MAX_PENDING_DIAGNOSTICS_PER_SESSION = 8;
/** Every read one link holds, answered ones included; the oldest answered read makes room first. */
const MAX_DIAGNOSTICS_PER_SESSION = 16;

/**
 * `SessionRegistry` over a process-local `Map`.
 *
 * ## What this is for, and what it is not for
 *
 * It is the adapter for **local development and the test suite**, where there is exactly
 * one engine process and Redis would be a dependency bought for nothing. It is
 * deliberately NOT labelled a "known limitation" the way `MINECRAFT_MODULE`'s presence
 * map is, because the difference is the seam: that map is reachable from its callers by
 * name, so replacing it is a change to every caller. This is behind `SESSION_REGISTRY`,
 * so replacing it is one line in `gateway.module.ts`.
 *
 * With more than one replica this adapter is wrong in both directions — a server
 * connected to replica A reads offline on B, and a dispatch from B reaches nobody. That
 * is not a bug to fix here; it is the reason `GatewayModule` refuses to boot on this
 * adapter when the deployment declares more than one replica.
 */
@Injectable()
export class InMemorySessionRegistry implements SessionRegistry {
  private readonly logger = new Logger(InMemorySessionRegistry.name);
  private readonly sessions = new Map<string, LinkSession>();

  register(session: LinkSession): Promise<LinkSession | null> {
    const displaced = this.sessions.get(session.serverId) ?? null;
    if (displaced && displaced.connectionId !== session.connectionId) {
      this.logger.warn(
        `Server ${session.serverId} already held connection ${displaced.connectionId}; ` +
          `superseded by ${session.connectionId}.`,
      );
    }
    this.sessions.set(session.serverId, session);
    return Promise.resolve(displaced);
  }

  /**
   * Compare-and-delete. Without the `connectionId` check a reconnect races its own
   * teardown: the new socket registers, the old socket's close fires afterwards, and the
   * entry the NEW socket just wrote is deleted — a connected server reading as offline
   * until its next reconnect. Nothing guarantees a close is processed before the
   * replacement's handshake.
   */
  unregister(serverId: string, connectionId: string): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing) return Promise.resolve(false);
    if (existing.connectionId !== connectionId) {
      this.logger.debug(
        `Ignoring close of stale connection ${connectionId} for server ${serverId} ` +
          `(current is ${existing.connectionId}).`,
      );
      return Promise.resolve(false);
    }
    this.sessions.delete(serverId);
    return Promise.resolve(true);
  }

  touch(
    serverId: string,
    connectionId: string,
    metrics?: LinkMetrics,
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) {
      return Promise.resolve(false);
    }
    existing.lastHeartbeatAt = new Date();
    // MERGE, never replace — see the port's note on `touch`. `!== undefined` and not a
    // truthiness check: zero players online is the most interesting value this can take.
    if (metrics?.onlinePlayers !== undefined) {
      existing.onlinePlayers = metrics.onlinePlayers;
    }
    if (metrics?.tps !== undefined) existing.tps = metrics.tps;
    if (metrics?.moduleHealth !== undefined) {
      existing.moduleHealth = metrics.moduleHealth;
      if (!metrics.moduleHealth.loaded.includes("presence")) {
        existing.positions = undefined;
      }
      if (!metrics.moduleHealth.loaded.includes("moderation")) {
        existing.inventories = undefined;
      }
      if (!metrics.moduleHealth.loaded.includes("regions")) {
        existing.regionCatalog = undefined;
        existing.regionCatalogExpiresAt = undefined;
        existing.regionCatalogUnavailable = undefined;
        existing.regionCatalogUnavailableExpiresAt = undefined;
        existing.regionCatalogRequest = undefined;
      }
    }
    return Promise.resolve(true);
  }

  setPositions(
    serverId: string,
    connectionId: string,
    positions: PlayerPosition[],
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) {
      return Promise.resolve(false);
    }
    if (existing.moduleHealth?.loaded.includes("presence") !== true) {
      return Promise.resolve(false);
    }
    // A full replace, not a merge: a position snapshot is complete by construction, and a
    // player who left must vanish from the map rather than linger at their last coordinate.
    existing.positions = positions;
    return Promise.resolve(true);
  }

  setNpcPositions(
    serverId: string,
    connectionId: string,
    npcPositions: NpcPosition[],
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) {
      return Promise.resolve(false);
    }
    // Full replace, like player positions: a despawned NPC must leave the map, not linger.
    existing.npcPositions = npcPositions;
    return Promise.resolve(true);
  }

  requestMapViewport(
    serverId: string,
    connectionId: string,
    request: MapViewportRequest,
  ): Promise<"created" | "renew" | "existing" | "rejected"> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) {
      return Promise.resolve("rejected");
    }
    this.expireViewports(existing);
    const consumerKey = this.viewportConsumerKey(request.worldKey, request.clientId);
    const currentId = existing.currentMapViewportByConsumer?.get(consumerKey);
    if (currentId === request.requestId && existing.mapViewports?.has(currentId)) {
      const assembly = existing.mapViewports.get(currentId)!;
      if (assembly.failure || assembly.completed) return Promise.resolve("existing");
      const now = Date.now();
      if (now - assembly.lastRenewedAt < VIEWPORT_RENEW_INTERVAL_MS) {
        return Promise.resolve("existing");
      }
      assembly.lastRenewedAt = now;
      assembly.expiresAt = now + VIEWPORT_PENDING_TTL_MS;
      return Promise.resolve("renew");
    }
    const current = currentId ? existing.mapViewports?.get(currentId) : undefined;
    if (current && current.request.generation > request.generation) {
      return Promise.resolve("rejected");
    }
    if (currentId) existing.mapViewports?.delete(currentId);
    const viewports = (existing.mapViewports ??= new Map());
    const now = Date.now();
    viewports.set(request.requestId, {
      request,
      assemblyDeadlineAt: now + VIEWPORT_ASSEMBLY_DEADLINE_MS,
      buildingSnapshotId: 0,
      expiresAt: now + VIEWPORT_PENDING_TTL_MS,
      lastRenewedAt: now,
      chunks: new Map(),
      encodedBytes: 0,
    });
    (existing.currentMapViewportByConsumer ??= new Map()).set(
      consumerKey,
      request.requestId,
    );
    while (viewports.size > MAX_ACTIVE_VIEWPORTS_PER_SESSION) {
      const oldestId = viewports.keys().next().value;
      if (!oldestId) break;
      const oldest = viewports.get(oldestId);
      if (!oldest) break;
      this.deleteViewport(
        existing,
        oldest.request.worldKey,
        oldest.request.clientId,
        oldestId,
      );
    }
    return Promise.resolve("created");
  }

  startMapViewport(
    serverId: string,
    connectionId: string,
    start: MapViewportStart,
  ): Promise<boolean> {
    const session = this.sessions.get(serverId);
    const assembly = this.currentViewport(session, connectionId, start);
    if (
      !assembly ||
      start.expectedTiles < 0 ||
      start.expectedTiles > MAX_VIEWPORT_TILES ||
      start.manifest.worldKey !== start.worldKey
    ) {
      return Promise.resolve(false);
    }
    if (assembly.failure) return Promise.resolve(false);
    assembly.buildingSnapshotId += 1;
    assembly.assemblyDeadlineAt = Date.now() + VIEWPORT_ASSEMBLY_DEADLINE_MS;
    assembly.expiresAt = Date.now() + VIEWPORT_PENDING_TTL_MS;
    assembly.manifest = start.manifest;
    assembly.expectedTiles = start.expectedTiles;
    assembly.chunks.clear();
    assembly.encodedBytes = 0;
    return Promise.resolve(true);
  }

  putMapViewportTile(
    serverId: string,
    connectionId: string,
    chunk: MapViewportTileChunk,
  ): Promise<boolean> {
    const session = this.sessions.get(serverId);
    const assembly = this.currentViewport(session, connectionId, {
      clientId: chunk.clientId,
      requestId: chunk.requestId,
      generation: chunk.generation,
      worldKey: chunk.tile.worldKey,
    });
    if (
      !assembly ||
      assembly.expectedTiles === undefined ||
      chunk.index < 0 ||
      chunk.index >= assembly.expectedTiles ||
      chunk.tile.worldKey !== assembly.request.worldKey ||
      chunk.tile.bytes.length > MAX_VIEWPORT_TILE_ENCODED_BYTES
    ) {
      return Promise.resolve(false);
    }
    const previous = assembly.chunks.get(chunk.index);
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(chunk.tile)) {
        this.rejectViewport(assembly);
        return Promise.resolve(false);
      }
      return Promise.resolve(true);
    }
    if (
      assembly.encodedBytes + chunk.tile.bytes.length >
      MAX_VIEWPORT_ENCODED_BYTES
    ) {
      this.rejectViewport(assembly);
      return Promise.resolve(false);
    }
    assembly.chunks.set(chunk.index, chunk.tile);
    assembly.encodedBytes += chunk.tile.bytes.length;
    return Promise.resolve(true);
  }

  completeMapViewport(
    serverId: string,
    connectionId: string,
    complete: MapViewportComplete,
  ): Promise<boolean> {
    const session = this.sessions.get(serverId);
    const assembly = this.currentViewport(session, connectionId, complete);
    if (
      !assembly ||
      assembly.expectedTiles !== complete.expectedTiles ||
      assembly.chunks.size !== complete.expectedTiles ||
      !assembly.manifest
    ) {
      return Promise.resolve(false);
    }
    for (let index = 0; index < complete.expectedTiles; index += 1) {
      if (!assembly.chunks.has(index)) return Promise.resolve(false);
    }
    assembly.completed = {
      manifest: assembly.manifest,
      tiles: Array.from(assembly.chunks.entries())
        .sort(([a], [b]) => a - b)
        .map(([, tile]) => tile),
    };
    assembly.completedSnapshotId = assembly.buildingSnapshotId;
    assembly.failure = undefined;
    assembly.assemblyDeadlineAt = null;
    assembly.expiresAt = Date.now() + VIEWPORT_PENDING_TTL_MS;
    return Promise.resolve(true);
  }

  rejectMapViewport(
    serverId: string,
    connectionId: string,
    rejected: MapViewportRejected,
  ): Promise<boolean> {
    const session = this.sessions.get(serverId);
    const assembly = this.currentViewport(session, connectionId, rejected);
    if (!assembly) return Promise.resolve(false);
    this.rejectViewport(assembly);
    return Promise.resolve(true);
  }

  consumeMapViewport(
    serverId: string,
    worldKey: string,
    requestId: string,
  ): Promise<
    | { status: "ready"; manifest: MapManifest; tiles: MapTile[] }
    | { status: "pending" | "expired" | "rejected" }
    | null
  > {
    const session = this.sessions.get(serverId);
    if (!session) return Promise.resolve(null);
    this.expireViewports(session);
    const assembly = session.mapViewports?.get(requestId);
    if (
      !assembly ||
      session.currentMapViewportByConsumer?.get(
        this.viewportConsumerKey(worldKey, assembly.request.clientId),
      ) !== requestId
    ) {
      return Promise.resolve(null);
    }
    if (assembly.completed) {
      const completed = assembly.completed;
      const completedWasCurrentBuild =
        assembly.completedSnapshotId === assembly.buildingSnapshotId;
      assembly.completed = undefined;
      assembly.completedSnapshotId = undefined;
      if (completedWasCurrentBuild) {
        assembly.manifest = undefined;
        assembly.chunks.clear();
        assembly.expectedTiles = undefined;
        assembly.encodedBytes = 0;
        assembly.assemblyDeadlineAt = null;
      }
      return Promise.resolve({ status: "ready", ...completed });
    }
    if (assembly.failure) return Promise.resolve({ status: assembly.failure });
    return Promise.resolve({ status: "pending" });
  }

  setWorldCatalog(
    serverId: string,
    connectionId: string,
    catalog: WorldCatalog,
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId)
      return Promise.resolve(false);
    existing.worldCatalog = catalog;
    return Promise.resolve(true);
  }

  setRegionCatalog(
    serverId: string,
    connectionId: string,
    catalog: import("@apeyron-engineering/shared-types").RegionCatalogSnapshot,
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) return Promise.resolve(false);
    const request = existing.regionCatalogRequest;
    if (!request || request.requestId !== catalog.requestId || request.world !== catalog.world || request.expiresAt < Date.now()) {
      return Promise.resolve(false);
    }
    existing.regionCatalog = catalog;
    existing.regionCatalogExpiresAt = Date.now() + REGION_CATALOG_RESPONSE_TTL_MS;
    existing.regionCatalogUnavailable = undefined;
    existing.regionCatalogUnavailableExpiresAt = undefined;
    existing.regionCatalogRequest = undefined;
    return Promise.resolve(true);
  }

  setRegionCatalogUnavailable(
    serverId: string,
    connectionId: string,
    unavailable: import("@apeyron-engineering/shared-types").RegionCatalogUnavailable,
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) return Promise.resolve(false);
    const request = existing.regionCatalogRequest;
    if (!request || request.requestId !== unavailable.requestId || request.world !== unavailable.world
      || request.expiresAt < Date.now()) return Promise.resolve(false);
    existing.regionCatalog = undefined;
    existing.regionCatalogExpiresAt = undefined;
    existing.regionCatalogUnavailable = unavailable;
    existing.regionCatalogUnavailableExpiresAt = Date.now() + REGION_CATALOG_RESPONSE_TTL_MS;
    existing.regionCatalogRequest = undefined;
    return Promise.resolve(true);
  }

  settleRegionCatalogNotModified(
    serverId: string,
    connectionId: string,
    unchanged: import("@apeyron-engineering/shared-types").RegionCatalogNotModified,
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) return Promise.resolve(false);
    const request = existing.regionCatalogRequest;
    if (!request || request.requestId !== unchanged.requestId || request.world !== unchanged.world
      || request.expiresAt < Date.now() || request.knownRevision !== unchanged.revision) {
      return Promise.resolve(false);
    }
    existing.regionCatalogRequest = undefined;
    return Promise.resolve(true);
  }

  consumeRegionCatalog(
    serverId: string,
    connectionId: string,
    world: string,
  ): Promise<{ snapshot: import("@apeyron-engineering/shared-types").RegionCatalogSnapshot | null;
    unavailable: import("@apeyron-engineering/shared-types").RegionCatalogUnavailable | null }> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) {
      return Promise.resolve({ snapshot: null, unavailable: null });
    }
    const now = Date.now();
    const snapshot = existing.regionCatalog?.world === world
      && (existing.regionCatalogExpiresAt ?? 0) >= now ? existing.regionCatalog : null;
    const unavailable = existing.regionCatalogUnavailable?.world === world
      && (existing.regionCatalogUnavailableExpiresAt ?? 0) >= now
      ? existing.regionCatalogUnavailable : null;
    existing.regionCatalog = undefined;
    existing.regionCatalogExpiresAt = undefined;
    existing.regionCatalogUnavailable = undefined;
    existing.regionCatalogUnavailableExpiresAt = undefined;
    return Promise.resolve({ snapshot, unavailable });
  }

  requestRegionCatalog(
    serverId: string,
    connectionId: string,
    request: { requestId: string; world: string; knownRevision: string | null; force: boolean },
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) return Promise.resolve(false);
    if (!request.force && existing.regionCatalogRequest
      && existing.regionCatalogRequest.world === request.world
      && existing.regionCatalogRequest.expiresAt >= Date.now()) {
      return Promise.resolve(false);
    }
    existing.regionCatalogRequest = {
      requestId: request.requestId,
      world: request.world,
      knownRevision: request.knownRevision,
      expiresAt: Date.now() + REGION_CATALOG_REQUEST_TTL_MS,
    };
    return Promise.resolve(true);
  }

  setInventory(
    serverId: string,
    connectionId: string,
    uuid: string,
    inventory: PlayerInventory,
  ): Promise<boolean> {
    const existing = this.sessions.get(serverId);
    if (!existing || existing.connectionId !== connectionId) {
      return Promise.resolve(false);
    }
    // Latest-wins per player: a fresher pull replaces this uuid's snapshot, leaving other players'
    // snapshots in place. Keyed by uuid so two panels open on two players cannot overwrite each other.
    // LRU-bounded (insertion order): a long session inspecting many players cannot grow this map
    // without limit — re-setting a uuid moves it to newest, and the oldest is evicted past the cap.
    const map = (existing.inventories ??= new Map());
    map.delete(uuid);
    map.set(uuid, inventory);
    if (map.size > MAX_INVENTORIES_PER_SESSION) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    return Promise.resolve(true);
  }

  getInventory(
    serverId: string,
    uuid: string,
  ): Promise<PlayerInventory | null> {
    return Promise.resolve(
      this.sessions.get(serverId)?.inventories?.get(uuid) ?? null,
    );
  }

  requestPlaceholderSuggestions(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<"created" | "existing" | "rejected"> {
    const session = this.sessions.get(serverId);
    if (!session || session.connectionId !== connectionId) return Promise.resolve("rejected");
    const requests = (session.placeholderSuggestions ??= new Map());
    const key = this.placeholderSuggestionKey(request);
    if (requests.has(key)) return Promise.resolve("existing");
    requests.set(key, { request, expiresAt: Date.now() + PLACEHOLDER_SUGGESTIONS_TTL_MS });
    return Promise.resolve("created");
  }

  getPlaceholderSuggestions(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<PlaceholderSuggestionsPage | "pending" | "unavailable" | null> {
    const session = this.sessions.get(serverId);
    if (!session || session.connectionId !== connectionId) return Promise.resolve(null);
    const state = session.placeholderSuggestions?.get(this.placeholderSuggestionKey(request));
    if (!state) return Promise.resolve(null);
    if (!state.result && state.expiresAt <= Date.now()) state.result = "unavailable";
    return Promise.resolve(state.result ?? "pending");
  }

  setPlaceholderSuggestionsPage(
    serverId: string,
    connectionId: string,
    page: PlaceholderSuggestionsPage,
  ): Promise<boolean> {
    const session = this.sessions.get(serverId);
    if (!session || session.connectionId !== connectionId) return Promise.resolve(false);
    const state = session.placeholderSuggestions?.get(this.placeholderSuggestionKey(page));
    if (!state || state.expiresAt <= Date.now() || state.result !== undefined) return Promise.resolve(false);
    state.result = page;
    return Promise.resolve(true);
  }

  setPlaceholderSuggestionsUnavailable(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<boolean> {
    const session = this.sessions.get(serverId);
    if (!session || session.connectionId !== connectionId) return Promise.resolve(false);
    const requests = session.placeholderSuggestions;
    const state = requests?.get(this.placeholderSuggestionKey(request));
    if (!state || state.expiresAt <= Date.now() || state.result !== undefined) return Promise.resolve(false);
    if (!request.cursor) {
      for (const [key, candidate] of requests ?? []) {
        if (candidate.request.requestId === request.requestId) requests?.delete(key);
      }
      requests?.set(this.placeholderSuggestionKey(request), { ...state, result: "unavailable" });
    } else {
      state.result = "unavailable";
    }
    return Promise.resolve(true);
  }

  requestDiagnostics(
    serverId: string,
    connectionId: string,
    slot: DiagnosticsRequestSlot,
  ): Promise<"created" | "existing" | "rejected" | "full"> {
    const session = this.sessions.get(serverId);
    if (!session || session.connectionId !== connectionId) return Promise.resolve("rejected");
    const requests = (session.diagnostics ??= new Map());
    const now = Date.now();
    this.pruneDiagnostics(requests, now);
    const existing = requests.get(slot.request.requestId);
    if (existing) {
      return Promise.resolve(
        diagnosticsSlotKey(existing.slot) === diagnosticsSlotKey(slot) ? "existing" : "rejected",
      );
    }
    let pending = 0;
    for (const state of requests.values()) {
      if (!state.result && state.expiresAt > now) pending++;
    }
    if (pending >= MAX_PENDING_DIAGNOSTICS_PER_SESSION) return Promise.resolve("full");
    for (const [requestId, state] of requests) {
      if (requests.size < MAX_DIAGNOSTICS_PER_SESSION) break;
      if (state.result) requests.delete(requestId);
    }
    if (requests.size >= MAX_DIAGNOSTICS_PER_SESSION) return Promise.resolve("full");
    requests.set(slot.request.requestId, { slot, expiresAt: now + DIAGNOSTICS_TTL_MS });
    return Promise.resolve("created");
  }

  getDiagnostics(
    serverId: string,
    connectionId: string,
    requestId: string,
  ): Promise<DiagnosticsSlotState | null> {
    const session = this.sessions.get(serverId);
    if (!session || session.connectionId !== connectionId) return Promise.resolve(null);
    const state = session.diagnostics?.get(requestId);
    if (!state) return Promise.resolve(null);
    if (!state.result && state.expiresAt <= Date.now()) {
      state.result = { status: "unavailable", reason: "timeout" };
    }
    return Promise.resolve(state.result ?? { status: "pending" });
  }

  setDiagnosticsLogSnapshot(
    serverId: string,
    connectionId: string,
    snapshot: DiagnosticsLogSnapshot,
  ): Promise<boolean> {
    const state = this.openDiagnostics(serverId, connectionId, snapshot.requestId);
    if (state?.slot.kind !== "log") return Promise.resolve(false);
    state.result = {
      status: "ready",
      kind: "log",
      result: { lines: snapshot.lines, truncated: snapshot.truncated, capturedAt: snapshot.capturedAt },
    };
    return Promise.resolve(true);
  }

  setDiagnosticsFilesPage(
    serverId: string,
    connectionId: string,
    page: DiagnosticsFilesPage,
  ): Promise<boolean> {
    const state = this.openDiagnostics(serverId, connectionId, page.requestId);
    // A page for another folder is not an answer to this request, whatever its id says.
    if (state?.slot.kind !== "files" || state.slot.request.path !== page.path) {
      return Promise.resolve(false);
    }
    state.result = {
      status: "ready",
      kind: "files",
      result: { path: page.path, entries: page.entries, nextCursor: page.nextCursor },
    };
    return Promise.resolve(true);
  }

  setDiagnosticsFileContent(
    serverId: string,
    connectionId: string,
    content: DiagnosticsFileContent,
  ): Promise<boolean> {
    const state = this.openDiagnostics(serverId, connectionId, content.requestId);
    if (state?.slot.kind !== "file" || state.slot.request.path !== content.path) {
      return Promise.resolve(false);
    }
    const { path, sha256, size, lines, maskedLines } = content;
    state.result = { status: "ready", kind: "file", result: { path, sha256, size, lines, maskedLines } };
    return Promise.resolve(true);
  }

  setDiagnosticsBackupsList(
    serverId: string,
    connectionId: string,
    list: DiagnosticsBackupsList,
  ): Promise<boolean> {
    const state = this.openDiagnostics(serverId, connectionId, list.requestId);
    if (state?.slot.kind !== "backups" || state.slot.request.path !== list.path) {
      return Promise.resolve(false);
    }
    state.result = { status: "ready", kind: "backups", result: { path: list.path, backups: list.backups } };
    return Promise.resolve(true);
  }

  setDiagnosticsChangePreview(
    serverId: string,
    connectionId: string,
    preview: DiagnosticsChangePreview,
  ): Promise<boolean> {
    const state = this.openDiagnostics(serverId, connectionId, preview.requestId);
    if (state?.slot.kind !== "preview") return Promise.resolve(false);
    const { outcome, hunks, size, backup } = preview;
    state.result = { status: "ready", kind: "preview", result: { outcome, hunks, size, backup } };
    return Promise.resolve(true);
  }

  setDiagnosticsUnavailable(
    serverId: string,
    connectionId: string,
    unavailable: DiagnosticsUnavailable,
  ): Promise<boolean> {
    const state = this.openDiagnostics(serverId, connectionId, unavailable.requestId);
    if (!state) return Promise.resolve(false);
    state.result = { status: "unavailable", reason: unavailable.reason };
    return Promise.resolve(true);
  }

  /** The still-pending, unexpired request a reply may settle — once, and only on its own socket. */
  private openDiagnostics(
    serverId: string,
    connectionId: string,
    requestId: string,
  ): DiagnosticsRequestState | null {
    const session = this.sessions.get(serverId);
    if (!session || session.connectionId !== connectionId) return null;
    const state = session.diagnostics?.get(requestId);
    if (!state || state.result !== undefined || state.expiresAt <= Date.now()) return null;
    return state;
  }

  private pruneDiagnostics(requests: Map<string, DiagnosticsRequestState>, now: number): void {
    for (const [requestId, state] of requests) {
      if (state.expiresAt + DIAGNOSTICS_RETENTION_MS <= now) requests.delete(requestId);
    }
  }

  get(serverId: string): Promise<LinkSession | null> {
    return Promise.resolve(this.sessions.get(serverId) ?? null);
  }

  listByTenant(tenantId: string): Promise<LinkSession[]> {
    return Promise.resolve(
      Array.from(this.sessions.values()).filter((s) => s.tenantId === tenantId),
    );
  }

  listAll(): Promise<LinkSession[]> {
    return Promise.resolve(Array.from(this.sessions.values()));
  }

  onlineAmong(serverIds: string[]): Promise<Set<string>> {
    const online = new Set<string>();
    for (const id of serverIds) if (this.sessions.has(id)) online.add(id);
    return Promise.resolve(online);
  }

  sessionsAmong(serverIds: string[]): Promise<Map<string, LinkSession>> {
    const found = new Map<string, LinkSession>();
    for (const id of serverIds) {
      const session = this.sessions.get(id);
      if (session) found.set(id, session);
    }
    return Promise.resolve(found);
  }

  private currentViewport(
    session: LinkSession | undefined,
    connectionId: string,
    value: { clientId: string; requestId: string; generation: number; worldKey: string },
  ) {
    if (!session || session.connectionId !== connectionId) return null;
    this.expireViewports(session);
    if (
      session.currentMapViewportByConsumer?.get(
        this.viewportConsumerKey(value.worldKey, value.clientId),
      ) !== value.requestId
    ) {
      return null;
    }
    const assembly = session.mapViewports?.get(value.requestId);
    if (!assembly || assembly.request.generation !== value.generation) return null;
    return assembly;
  }

  private expireViewports(session: LinkSession): void {
    const now = Date.now();
    for (const [requestId, assembly] of session.mapViewports ?? []) {
      if (assembly.failure) {
        if (assembly.expiresAt <= now) this.deleteViewport(
          session, assembly.request.worldKey, assembly.request.clientId, requestId);
        continue;
      }
      const incompleteExpired = assembly.assemblyDeadlineAt !== null &&
        (assembly.expiresAt <= now || assembly.assemblyDeadlineAt <= now);
      const unconsumedCompletedExpired = assembly.completed && assembly.expiresAt <= now;
      if (incompleteExpired || unconsumedCompletedExpired) {
        assembly.failure = "expired";
        assembly.assemblyDeadlineAt = null;
        assembly.completed = undefined;
        assembly.manifest = undefined;
        assembly.chunks.clear();
        assembly.expectedTiles = undefined;
        assembly.encodedBytes = 0;
        assembly.expiresAt = now + VIEWPORT_FAILURE_TTL_MS;
      } else if (assembly.assemblyDeadlineAt === null && assembly.expiresAt <= now) {
        this.deleteViewport(session, assembly.request.worldKey, assembly.request.clientId, requestId);
      }
    }
  }

  private rejectViewport(assembly: MapViewportAssembly): void {
    assembly.failure = "rejected";
    assembly.assemblyDeadlineAt = null;
    assembly.manifest = undefined;
    assembly.chunks.clear();
    assembly.expectedTiles = undefined;
    assembly.encodedBytes = 0;
    assembly.expiresAt = Date.now() + VIEWPORT_FAILURE_TTL_MS;
  }

  private deleteViewport(
    session: LinkSession,
    worldKey: string,
    clientId: string,
    requestId: string,
  ): void {
    session.mapViewports?.delete(requestId);
    const key = this.viewportConsumerKey(worldKey, clientId);
    if (session.currentMapViewportByConsumer?.get(key) === requestId) {
      session.currentMapViewportByConsumer.delete(key);
    }
  }

  private viewportConsumerKey(worldKey: string, clientId: string): string {
    return `${worldKey}/${clientId}`;
  }

  private placeholderSuggestionKey(request: PlaceholderSuggestionsRequest): string {
    return `${request.requestId}\u0000${request.search}\u0000${request.cursor ?? ""}`;
  }
}

function diagnosticsSlotKey(slot: DiagnosticsRequestSlot): string {
  switch (slot.kind) {
    case "log":
      return `log\u0000${slot.request.maxLines}\u0000${slot.request.maxBytes}`;
    case "files":
      return `files\u0000${slot.request.path}\u0000${slot.request.cursor ?? ""}`;
    case "file":
    case "backups":
      return `${slot.kind}\u0000${slot.request.path}`;
    case "preview":
      return `preview\u0000${createHash("sha256").update(JSON.stringify(slot.request.change)).digest("hex")}`;
  }
}

/**
 * `DispatchBus` for a single process: "route to the owning replica" collapses to "call
 * the local delivery function", because this replica is the only one there is.
 *
 * The indirection still earns its place — it is what lets the WebSocket server be written
 * against `publish()` from the first line, so the Redis adapter is a swap rather than a
 * rewrite of every caller.
 */
@Injectable()
export class InMemoryDispatchBus implements DispatchBus {
  private readonly logger = new Logger(InMemoryDispatchBus.name);
  private deliver?: (serverId: string, frame: GatewayFrame) => Promise<boolean>;

  onLocalDelivery(
    handler: (serverId: string, frame: GatewayFrame) => Promise<boolean>,
  ): void {
    if (this.deliver) {
      // Two delivery handlers means two WebSocket servers on one bus, and the second
      // would silently win. Louder than a lost frame nobody can explain.
      this.logger.error(
        "A local delivery handler was already registered; overwriting it.",
      );
    }
    this.deliver = handler;
  }

  async publish(serverId: string, frame: GatewayFrame): Promise<boolean> {
    if (!this.deliver) {
      this.logger.error(
        `Dispatch to ${serverId} dropped: no local delivery handler registered.`,
      );
      return false;
    }
    return this.deliver(serverId, frame);
  }
}
