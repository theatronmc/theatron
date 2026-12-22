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
import { present } from "engine/shared/present.ts";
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
import { TenantAdminGuard, TenantContextService, TenantGuard } from "engine/modules/tenancy";
import { ListQueryDto, ServerService } from "engine/modules/core";
import { ServerSessionRepository } from "engine/modules/gateway/database/repositories/server-session.repository.ts";
import { ServerLinkService } from "engine/modules/gateway/services/server-link.service.ts";
import { HeadProxyService } from "engine/modules/gateway/services/head-proxy.service.ts";
import { LivePlayerService } from "engine/modules/gateway/services/live-player.service.ts";
import { LivePlayerQueryDto } from "engine/modules/gateway/dtos/live-player-query.dto.ts";
import { MapViewportQueryDto } from "engine/modules/gateway/dtos/map-viewport-query.dto.ts";
import { PlaceholderSuggestionsQueryDto } from "engine/modules/gateway/dtos/placeholder-suggestions-query.dto.ts";
import { DiagnosticsFilesQueryDto, DiagnosticsLogQueryDto } from "engine/modules/gateway/dtos/diagnostics-query.dto.ts";
import {
  DIAGNOSTICS_LOG_MAX_LIMITS,
  ServerDiagnosticsService,
} from "engine/modules/gateway/services/server-diagnostics.service.ts";
import { gatewayFrame } from "engine/modules/gateway/gateway.constants.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type SessionRegistry,
} from "engine/modules/gateway/ports/session-registry.port.ts";

@ApiTags("Servers")
@Controller("api/tenants/server-links")
@UseGuards(TenantGuard)
export class ServerLinkController {
  constructor(
    private readonly servers: ServerService,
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

  @Get()
  @ApiOperation({ summary: "Link state for every server in the tenant" })
  async list(): Promise<{ data: ServerLinkRow[] }> {
    const servers = await this.servers.listForScope();
    const states = await this.links.stateForMany(servers);
    return {
      data: servers.map((s) => ({
        serverId: s.id,
        serverName: s.name,
        ...present(states.get(s.id), `link state of server ${s.id}`),
      })),
    };
  }

  @Get("fleet")
  @ApiOperation({
    summary: "Servers, paged and ordered by live-connection state",
  })
  async listServersByPresence(@Query() query: ListQueryDto) {
    const tenantId = this.tenantCtx.requireTenantId();
    const live = await this.registry.listByTenant(tenantId);
    return this.servers.listOrderedByPresence({
      onlineIds: live.map((s) => s.serverId),
      search: query.search,
      limit: query.limit,
      offset: query.offset,
    });
  }

  @Get(":serverId")
  @ApiOperation({ summary: "One server's link state and recent sessions" })
  async get(@Param("serverId", ParseUUIDPipe) serverId: string) {
    const server = await this.requireVisibleServer(serverId);

    const [state, sessions] = await Promise.all([this.links.stateFor(server), this.sessions.recentForServer(serverId)]);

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
    const registration = await this.registry.requestPlaceholderSuggestions(serverId, session.connectionId, request);
    if (registration === "rejected") return { status: "unavailable" };
    if (registration === "created") {
      const delivered = await this.bus.publish(serverId, gatewayFrame("placeholder.suggestions.request", request));
      if (!delivered) {
        await this.registry.setPlaceholderSuggestionsUnavailable(serverId, session.connectionId, request);
      }
    }
    const result = await this.registry.getPlaceholderSuggestions(serverId, session.connectionId, request);
    if (!result || result === "unavailable") return { status: "unavailable" };
    if (result === "pending") return { status: "pending" };
    return { status: "ready", items: result.items, nextCursor: result.nextCursor };
  }

  @Get(":serverId/diagnostics/log")
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Request and read one redacted Server Log Snapshot" })
  diagnosticsLog(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query() query: DiagnosticsLogQueryDto,
  ): Promise<DiagnosticsView<DiagnosticsLogResult>> {
    return this.diagnostics.readLog(serverId, query.requestId, DIAGNOSTICS_LOG_MAX_LIMITS);
  }

  @Get(":serverId/diagnostics/files")
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Request and read one Server File Listing page" })
  diagnosticsFiles(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query() query: DiagnosticsFilesQueryDto,
  ): Promise<DiagnosticsView<DiagnosticsFilesResult>> {
    return this.diagnostics.listFiles(serverId, query.requestId, query.path ?? "", query.cursor);
  }

  @Get(":serverId/positions")
  @ApiOperation({ summary: "Live player positions for one server" })
  async positions(@Param("serverId", ParseUUIDPipe) serverId: string): Promise<PlayerPositions> {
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

  @Get(":serverId/npc-positions")
  @ApiOperation({ summary: "Live NPC positions for one server" })
  async npcPositions(@Param("serverId", ParseUUIDPipe) serverId: string): Promise<NpcPositions> {
    await this.requireVisibleServer(serverId);

    const session = await this.registry.get(serverId);
    return { npcs: session?.npcPositions ?? [] };
  }

  @Get(":serverId/worlds")
  @ApiOperation({ summary: "Provider-neutral Server World catalog" })
  async worlds(@Param("serverId", ParseUUIDPipe) serverId: string): Promise<WorldCatalog> {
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
    const registration = await this.registry.requestMapViewport(serverId, session.connectionId, request);
    if (registration === "rejected") return empty("rejected");
    if (registration === "created") {
      await this.bus.publish(serverId, gatewayFrame("map.viewport.request", request));
    } else if (registration === "renew") {
      await this.bus.publish(serverId, gatewayFrame("map.viewport.renew", request));
    }
    const consumed = await this.registry.consumeMapViewport(serverId, worldKey, query.requestId);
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
    if (
      !session.runtimeCapabilities?.includes(REGION_CATALOG_CAPABILITY) ||
      !session.moduleHealth?.loaded.includes("regions")
    ) {
      return { status: "unsupported", snapshot: null, reason: "WorldGuard Regions capability unavailable" };
    }
    if (!session.worldCatalog?.worlds.some((world) => world.worldKey === worldKey)) {
      throw new NotFoundException("Server World not found");
    }
    const completed = await this.registry.consumeRegionCatalog(serverId, session.connectionId, worldKey);
    const knownRevision = force ? null : (completed.snapshot?.revision ?? null);
    const requestId = randomUUID();
    if (
      await this.registry.requestRegionCatalog(serverId, session.connectionId, {
        requestId,
        world: worldKey,
        knownRevision,
        force,
      })
    ) {
      await this.bus.publish(
        serverId,
        gatewayFrame("region.catalog.request", {
          requestId,
          world: worldKey,
          knownRevision,
        }),
      );
    }
    if (completed.unavailable) {
      return { status: "unavailable", snapshot: null, reason: completed.unavailable.reason };
    }
    if (completed.snapshot) {
      return { status: "live", snapshot: completed.snapshot, reason: null };
    }
    return { status: "pending", snapshot: null, reason: null };
  }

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

    const payload: PlayerInventoryRequest = { uuid, requestId: randomUUID() };
    await this.bus.publish(serverId, gatewayFrame("player.inventory.request", payload));

    const inventory = await this.registry.getInventory(serverId, uuid);
    return { inventory: inventory ?? null };
  }
}
