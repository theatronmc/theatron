import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { randomUUID } from "node:crypto";
import { MAP_VIEWPORT_CAPABILITY, REGION_CATALOG_CAPABILITY } from "@apeyron-engineering/shared-types";
import type {
  DiagnosticsFilesResult,
  DiagnosticsLogResult,
  DiagnosticsView,
  MapViewportView,
  RegionCatalogView,
  NpcPositions,
  PlayerHead,
  PlayerInventory,
  PlayerInventoryRequest,
  PlaceholderSuggestionsRequest,
  PlaceholderSuggestionsView,
  PlayerPositions,
  LivePlayerDetail,
  LivePlayerRoster,
  ServerLinkRow,
  WorldCatalog,
} from "@apeyron-engineering/shared-types";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { ServerService } from "../../CORE_MODULE/services/server.service.ts";
import { ListQueryDto } from "../../CORE_MODULE/dtos/list-query.dto.ts";
import { ServerSessionRepository } from "../database/repositories/server-session.repository.ts";
import { ServerLinkService } from "../services/server-link.service.ts";
import { HeadProxyService } from "../services/head-proxy.service.ts";
import { LivePlayerService } from "../services/live-player.service.ts";
import { LivePlayerQueryDto } from "../dtos/live-player-query.dto.ts";
import { MapViewportQueryDto } from "../dtos/map-viewport-query.dto.ts";
import { PlaceholderSuggestionsQueryDto } from "../dtos/placeholder-suggestions-query.dto.ts";
import { DiagnosticsFilesQueryDto, DiagnosticsLogQueryDto } from "../dtos/diagnostics-query.dto.ts";
import {
  DIAGNOSTICS_SUPPORT_LOG_LIMITS,
  ServerDiagnosticsService,
} from "../services/server-diagnostics.service.ts";
import { gatewayFrame } from "../gateway.constants.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type SessionRegistry,
} from "../ports/session-registry.port.ts";

/**
 * The link surface: whether each of a tenant's servers is currently connected, and the
 * history behind that answer.
 *
 * ## Why `api/tenants/server-links` and not `api/tenants/servers/:id/link`
 *
 * Two reasons, and the second is the one that matters.
 *
 * The presentational one: `ServerController` in `CORE_MODULE` owns `api/tenants/servers`
 * and has a `@Get(":id")`. A sibling route `api/tenants/servers/link` would be shadowed by
 * it — Nest matches in registration order, so which one wins depends on the order of
 * `registered-modules.ts`. Correctness that depends on the order of an array is
 * correctness waiting to break.
 *
 * The structural one: `CORE_MODULE` must not depend on `GATEWAY_MODULE`. The gateway
 * already imports CORE for `ServerRepository`, so hanging link state off the server
 * listing would make that a cycle — and the direction it would have to be resolved in is
 * the wrong one. A server exists whether or not anything ever connects to it; the link is
 * a fact ABOUT a server, owned by the module that establishes it.
 *
 * `TenantGuard` on the class: no handler here is reachable without a resolved tenant
 * frame. Reads are open to any member — link state is not a credential.
 */
@ApiTags("Servers")
@Controller("api/tenants/server-links")
@UseGuards(TenantGuard)
export class ServerLinkController {
  constructor(
    private readonly servers: ServerRepository,
    private readonly serverService: ServerService,
    private readonly tenantCtx: TenantContextService,
    private readonly sessions: ServerSessionRepository,
    private readonly links: ServerLinkService,
    private readonly heads: HeadProxyService,
    private readonly livePlayers: LivePlayerService,
    private readonly diagnostics: ServerDiagnosticsService,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  private async requireVisibleServer(serverId: string) {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    return server;
  }

  /**
   * Link state for every server in the tenant.
   *
   * Kept separate from `GET api/tenants/servers` on purpose: the server list is
   * cacheable, stable data, and this is live. Merging them would make the whole server
   * list uncacheable so that one column could be fresh.
   */
  @Get()
  @ApiOperation({ summary: "Link state for every server in the tenant" })
  async list(): Promise<{ data: ServerLinkRow[] }> {
    const servers = await this.servers.findAllForScope();
    const states = await this.links.stateForMany(servers);
    return {
      data: servers.map((s) => ({
        serverId: s.id,
        serverName: s.name,
        ...states.get(s.id)!,
      })),
    };
  }

  /**
   * The server list, paged and ordered by live-connection state: online first, then
   * offline, then never-connected, alphabetical within each group.
   *
   * This is the presence-ordered twin of `GET api/tenants/servers` (CORE), and it lives
   * HERE for the reason the class comment gives: "online" is a fact the session registry
   * owns, and CORE must not import GATEWAY to learn it. So this handler reads the online
   * ids from the registry and hands them to CORE's `ServerService` as plain data — the
   * ordering runs as one Postgres query, so pagination is correct across pages, and the
   * cacheable CORE listing stays untouched for callers that do not want a live sort.
   *
   * Keep this static path before the server ID parameter. The fleet segment
   * avoids colliding with server listings for explicitly selected tenants.
   */
  @Get("fleet")
  @ApiOperation({
    summary: "Servers, paged and ordered by live-connection state",
  })
  async listServersByPresence(@Query() query: ListQueryDto) {
    const tenantId = this.tenantCtx.requireTenantId();
    const live = await this.registry.listByTenant(tenantId);
    return this.serverService.listOrderedByPresence({
      onlineIds: live.map((s) => s.serverId),
      search: query.search,
      limit: query.limit,
      offset: query.offset,
    });
  }

  /**
   * One server's link, with its recent sessions.
   *
   * A server belonging to another tenant is NOT FOUND, never forbidden — the repository
   * is on the tenant seam, so the row is invisible rather than refused. A 403 here would
   * confirm the id exists and turn this route into a cross-tenant existence oracle (the
   * property `test/security/isolation.e2e.test.ts` exists to hold).
   */
  @Get(":serverId")
  @ApiOperation({ summary: "One server's link state and recent sessions" })
  async get(@Param("serverId", ParseUUIDPipe) serverId: string) {
    const server = await this.requireVisibleServer(serverId);

    const [state, sessions] = await Promise.all([
      this.links.stateFor(server),
      this.sessions.recentForServer(serverId),
    ]);

    return {
      serverId: server.id,
      serverName: server.name,
      ...state,
      sessions: sessions.map((s) => ({
        id: s.id,
        connectedAt: s.connectedAt.toISOString(),
        disconnectedAt: s.disconnectedAt?.toISOString() ?? null,
        lastHeartbeatAt: s.lastHeartbeatAt?.toISOString() ?? null,
        pluginVersion: s.pluginVersion ?? null,
        minecraftVersion: s.minecraftVersion ?? null,
        serverBrand: s.serverBrand ?? null,
        closeCode: s.closeCode ?? null,
        closeReason: s.closeReason ?? null,
      })),
    };
  }

  @Get(":serverId/placeholder-suggestions")
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Request one page of live PlaceholderAPI suggestions" })
  async placeholderSuggestions(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query() query: PlaceholderSuggestionsQueryDto,
  ): Promise<PlaceholderSuggestionsView> {
    await this.requireVisibleServer(serverId);
    const session = await this.registry.get(serverId);
    if (session?.moduleHealth?.loaded.includes("quest") !== true) {
      return { status: "unavailable" };
    }
    const request: PlaceholderSuggestionsRequest = {
      requestId: query.requestId,
      search: (query.search ?? "").trim().toLowerCase().replace(/\s+/g, " "),
      ...(query.cursor ? { cursor: query.cursor } : {}),
    };
    const registration = await this.registry.requestPlaceholderSuggestions(
      serverId,
      session.connectionId,
      request,
    );
    if (registration === "rejected") return { status: "unavailable" };
    if (registration === "created") {
      const delivered = await this.bus.publish(
        serverId,
        gatewayFrame("placeholder.suggestions.request", request),
      );
      if (!delivered) {
        await this.registry.setPlaceholderSuggestionsUnavailable(
          serverId,
          session.connectionId,
          request,
        );
      }
    }
    const result = await this.registry.getPlaceholderSuggestions(
      serverId,
      session.connectionId,
      request,
    );
    if (!result || result === "unavailable") return { status: "unavailable" };
    if (result === "pending") return { status: "pending" };
    return { status: "ready", items: result.items, nextCursor: result.nextCursor };
  }

  /**
   * One redacted Server Log Snapshot from the Diagnostics Module (ADR-0129). Request-and-read: the
   * first call for a `requestId` sends the request, later polls with the same id read its state.
   * GET on purpose — nothing is mutated or persisted, so Tenant Support Mode can use it.
   */
  @Get(":serverId/diagnostics/log")
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Request and read one redacted Server Log Snapshot" })
  diagnosticsLog(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query() query: DiagnosticsLogQueryDto,
  ): Promise<DiagnosticsView<DiagnosticsLogResult>> {
    return this.diagnostics.readLog(serverId, query.requestId, DIAGNOSTICS_SUPPORT_LOG_LIMITS);
  }

  /** One Server File Listing page for one folder (ADR-0129); same request-and-read contract as the log. */
  @Get(":serverId/diagnostics/files")
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Request and read one Server File Listing page" })
  diagnosticsFiles(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query() query: DiagnosticsFilesQueryDto,
  ): Promise<DiagnosticsView<DiagnosticsFilesResult>> {
    return this.diagnostics.listFiles(serverId, query.requestId, query.path ?? "", query.cursor);
  }

  /**
   * Live player positions for one server — PRESENCE, read from the volatile registry, never a
   * table (see {@link SessionRegistry}). The operator's map polls this to draw live dots.
   *
   * Empty (not 404) when the server is offline or has reported no snapshot yet: an online server
   * with nobody on it is a real, renderable state. A FOREIGN server id is 404, like everywhere
   * on the tenant seam — a 403 would confirm the id exists.
   */
  @Get(":serverId/positions")
  @ApiOperation({ summary: "Live player positions for one server" })
  async positions(
    @Param("serverId", ParseUUIDPipe) serverId: string,
  ): Promise<PlayerPositions> {
    await this.requireVisibleServer(serverId);

    const session = await this.registry.get(serverId);
    return { players: session?.positions ?? [] };
  }

  @Get(":serverId/players")
  @ApiOperation({ summary: "Online players for one server" })
  async players(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query() query: LivePlayerQueryDto,
  ): Promise<LivePlayerRoster> {
    await this.requireVisibleServer(serverId);
    return this.livePlayers.roster(serverId, query);
  }

  @Get(":serverId/players/:key")
  @ApiOperation({ summary: "One online player's live detail" })
  async player(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("key") key: string,
  ): Promise<LivePlayerDetail> {
    await this.requireVisibleServer(serverId);
    return this.livePlayers.detail(serverId, key);
  }

  /**
   * Live NPC positions for one server — the sibling of {@link positions} for spawned Citizens
   * characters (ADR-0030). Presence from the volatile registry, empty (not 404) when offline or
   * unreported; a FOREIGN server id is 404 like the rest of the tenant seam.
   */
  @Get(":serverId/npc-positions")
  @ApiOperation({ summary: "Live NPC positions for one server" })
  async npcPositions(
    @Param("serverId", ParseUUIDPipe) serverId: string,
  ): Promise<NpcPositions> {
    await this.requireVisibleServer(serverId);

    const session = await this.registry.get(serverId);
    return { npcs: session?.npcPositions ?? [] };
  }

  @Get(":serverId/worlds")
  @ApiOperation({ summary: "Provider-neutral Server World catalog" })
  async worlds(
    @Param("serverId", ParseUUIDPipe) serverId: string,
  ): Promise<WorldCatalog> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");

    const session = await this.registry.get(serverId);
    if (session?.worldCatalog) return session.worldCatalog;
    return {
      worlds: [],
      renderingPolicy: "UNKNOWN",
      renderingPolicyCapabilities: [],
    };
  }

  @Get(":serverId/worlds/:worldKey/map/viewport")
  @ApiOperation({ summary: "Request and read one bounded live map viewport" })
  async mapViewport(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("worldKey") worldKey: string,
    @Query() query: MapViewportQueryDto,
  ): Promise<MapViewportView> {
    await this.requireVisibleServer(serverId);
    if (query.maxX <= query.minX || query.maxZ <= query.minZ) {
      throw new BadRequestException("Viewport bounds must have positive area");
    }
    const spanX = query.maxX - query.minX;
    const spanZ = query.maxZ - query.minZ;
    if (spanX > 4_194_304 || spanZ > 4_194_304) {
      throw new BadRequestException("Viewport exceeds the maximum world span");
    }

    const session = await this.registry.get(serverId);
    const empty = (status: MapViewportView["status"]): MapViewportView => ({
      status,
      clientId: query.clientId,
      requestId: query.requestId,
      generation: query.generation,
      manifest: null,
      tiles: [],
    });
    if (!session) return empty("unavailable");
    if (!session.runtimeCapabilities?.includes(MAP_VIEWPORT_CAPABILITY)) {
      return empty("unsupported");
    }
    if (!session.worldCatalog?.worlds.some((world) => world.worldKey === worldKey)) {
      throw new NotFoundException("Server World not found");
    }

    const request = {
      clientId: query.clientId,
      requestId: query.requestId,
      generation: query.generation,
      worldKey,
      worldMinX: query.minX,
      worldMinZ: query.minZ,
      worldMaxX: query.maxX,
      worldMaxZ: query.maxZ,
      viewportWidthPx: query.viewportWidthPx,
      viewportHeightPx: query.viewportHeightPx,
    };
    const registration = await this.registry.requestMapViewport(
      serverId,
      session.connectionId,
      request,
    );
    if (registration === "rejected") return empty("rejected");
    if (registration === "created") {
      await this.bus.publish(
        serverId,
        gatewayFrame("map.viewport.request", request),
      );
    } else if (registration === "renew") {
      await this.bus.publish(
        serverId,
        gatewayFrame("map.viewport.renew", request),
      );
    }
    const consumed = await this.registry.consumeMapViewport(
      serverId,
      worldKey,
      query.requestId,
    );
    if (!consumed || consumed.status === "pending") return empty("pending");
    if (consumed.status !== "ready") return empty(consumed.status);
    return {
      status: "ready",
      clientId: query.clientId,
      requestId: query.requestId,
      generation: query.generation,
      manifest: consumed.manifest,
      tiles: consumed.tiles,
    };
  }

  @Get(":serverId/worlds/:worldKey/regions/live")
  @ApiOperation({ summary: "Read the selected world's volatile provider Region catalog" })
  async liveRegions(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("worldKey") worldKey: string,
    @Query("force") forceRaw?: string,
  ): Promise<RegionCatalogView> {
    if (forceRaw !== undefined && forceRaw !== "true" && forceRaw !== "false") {
      throw new BadRequestException("force must be true or false");
    }
    const force = forceRaw === "true";
    await this.requireVisibleServer(serverId);
    const session = await this.registry.get(serverId);
    if (!session) return { status: "unavailable", snapshot: null, reason: "Server offline" };
    if (!session.runtimeCapabilities?.includes(REGION_CATALOG_CAPABILITY)
      || !session.moduleHealth?.loaded.includes("regions")) {
      return { status: "unsupported", snapshot: null, reason: "WorldGuard Regions capability unavailable" };
    }
    if (!session.worldCatalog?.worlds.some((world) => world.worldKey === worldKey)) {
      throw new NotFoundException("Server World not found");
    }
    const completed = await this.registry.consumeRegionCatalog(serverId, session.connectionId, worldKey);
    const knownRevision = force ? null : completed.snapshot?.revision ?? null;
    const requestId = randomUUID();
    if (await this.registry.requestRegionCatalog(serverId, session.connectionId, {
      requestId, world: worldKey, knownRevision, force,
    })) {
      await this.bus.publish(serverId, gatewayFrame("region.catalog.request", {
        requestId,
        world: worldKey,
        knownRevision,
      }));
    }
    if (completed.unavailable) {
      return { status: "unavailable", snapshot: null, reason: completed.unavailable.reason };
    }
    if (completed.snapshot) {
      return { status: "live", snapshot: completed.snapshot, reason: null };
    }
    return { status: "pending", snapshot: null, reason: null };
  }

  /**
   * A proxied avatar HEAD for a player (uuid or name), so the map can draw a face without the
   * browser ever calling a third-party skin host (ADR-0030). Scoped under the server for auth and
   * isolation: a FOREIGN server id is 404, like every route here. `key` is the uuid (preferred) or
   * a name; `?name=` carries the name fallback for offline-mode uuids Crafatar can only Steve.
   *
   * Not a tenant resource itself — the face is public — but gating it on a server the caller can
   * see keeps the proxy from being an open avatar relay and satisfies the isolation fence.
   */
  @Get(":serverId/heads/:key")
  @ApiOperation({ summary: "Proxied avatar head for a player uuid or name" })
  async head(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("key") key: string,
    @Query("name") name?: string,
  ): Promise<PlayerHead> {
    await this.requireVisibleServer(serverId);
    return this.heads.resolve(key, name);
  }

  /**
   * One player's LIVE inventory, pulled ON DEMAND (ADR-0033/sprint 13).
   *
   * ## Request + read in one call, on purpose
   *
   * A full bag is too heavy to ride the 2 s positions broadcast for data nobody is looking at
   * (ADR-0012), so it is fetched only when the operator opens the moderation modal. This route has a
   * SIDE EFFECT: it dispatches a fresh `player.inventory.request` down the plugin-held socket over
   * `DISPATCH_BUS` (a no-op when the server is offline), then returns the LAST snapshot the plugin
   * pushed for this uuid — `null` on the first call (the request has only just gone out) and the
   * landed snapshot on a later poll. The web polls this every 2 s while the panel is open; correlate
   * on `uuid` + the plugin-echoed `requestId` so two panels on two players cannot cross wires.
   *
   * Relayed, never stored (ADR-0030): the snapshot lives only in the volatile registry, like
   * positions and map tiles. A FOREIGN server id is 404, never 403, like every route here — a 403
   * would confirm the id exists and turn it into a cross-tenant existence oracle.
   */
  @Get(":serverId/inventory/:uuid")
  @ApiOperation({
    summary: "Request and read one player's live inventory on demand",
  })
  async inventory(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("uuid", ParseUUIDPipe) uuid: string,
  ): Promise<{ inventory: PlayerInventory | null }> {
    await this.requireVisibleServer(serverId);

    const session = await this.registry.get(serverId);
    if (session?.moduleHealth?.loaded.includes("moderation") !== true) {
      return { inventory: null };
    }

    // Dispatch a fresh request every poll only after the Moderation module check above: the engine
    // generates the `requestId`, and the module echoes it on `player.inventory`. A raced disconnect
    // is fine — the read below returns whatever was last held (or null).
    const payload: PlayerInventoryRequest = { uuid, requestId: randomUUID() };
    await this.bus.publish(
      serverId,
      gatewayFrame("player.inventory.request", payload),
    );

    const inventory = await this.registry.getInventory(serverId, uuid);
    return { inventory: inventory ?? null };
  }
}
