import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import {
  GATEWAY_PATH,
  GATEWAY_PROTOCOL_VERSION,
  GatewayCloseCode,
  LOCAL_DEVELOPMENT_CAPABILITY,
  PROTECTED_RUNTIME_CAPABILITY,
  type GatewayFrame,
  type GatewayFrameType,
  type LinkHeartbeat,
  type LinkHello,
  type PluginUpdateNotice,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "engine/modules/tenancy";
import { PluginReleaseService, ServerReports, ServerService } from "engine/modules/core";
import { InstallationProofService } from "engine/modules/gateway/services/installation-proof.service.ts";
import { DeploymentAckService } from "engine/modules/gateway/services/deployment-ack.service.ts";
import { DeploymentAvailableNoticeService } from "engine/modules/gateway/services/deployment-available-notice.service.ts";
import { ServerModulePlanRequirementsService } from "engine/modules/gateway/services/server-module-plan-requirements.service.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type SessionRegistry,
} from "engine/modules/gateway/ports/session-registry.port.ts";
import { LinkSessionService } from "engine/modules/gateway/services/link-session.service.ts";
import {
  parseContentCapabilityCatalog,
  parseNpcCapabilityCatalog,
  type CatalogParseResult,
} from "engine/modules/gateway/parsers/capability-catalog.parser.ts";
import {
  describePayloadParseError,
  parseInboundGatewayFrame,
  parseDeploymentAck,
  invalidBedrockStatus,
  parseLinkHeartbeat,
  parseLinkHello,
  parseMapViewportComplete,
  parseMapViewportRejected,
  parseMapViewportStart,
  parseMapViewportTile,
  parseWorldCatalog,
  parseRegionCatalog,
  parseRegionCatalogUnavailable,
  parseRegionCatalogNotModified,
  parseNpcPositions,
  parsePlayerInventory,
  parseDiagnosticsBackupsList,
  parseDiagnosticsChangePreview,
  parseDiagnosticsChangeResult,
  parseDiagnosticsFileContent,
  parseDiagnosticsFilesPage,
  parseDiagnosticsLogSnapshot,
  parseDiagnosticsUnavailable,
  parsePlaceholderSuggestionsPage,
  parsePlaceholderSuggestionsUnavailable,
  parsePlayerModerateResult,
  parseMapRenderResult,
  parseStoryVariablesResetResult,
  parsePermissionProviderStatus,
  parsePermissionSnapshotStructural,
  parsePermissionSnapshotUsers,
  parsePermissionSnapshotFailed,
  parsePermissionCatalog,
  parsePermissionCatalogManifest,
  parsePermissionCatalogPage,
  parsePlayerPositions,
  type InboundGatewayFrame,
} from "engine/modules/gateway/parsers/gateway-inbound.parser.ts";
import {
  GATEWAY_DIAGNOSTICS_CHANGE_RESULT,
  GATEWAY_MODERATE_RESULT,
  GATEWAY_SERVER_DISCONNECTED,
  GATEWAY_SERVER_LINKED,
  GATEWAY_SERVER_LINK_OPENING,
  GATEWAY_BEDROCK_STATUS_REPORTED,
  GATEWAY_PERMISSION_PROVIDER_STATUS,
  GATEWAY_DEPLOYMENT_APPLIED,
  GATEWAY_DEPLOYMENT_FAILED,
  GATEWAY_PERMISSION_SNAPSHOT_STRUCTURAL,
  GATEWAY_PERMISSION_SNAPSHOT_USERS,
  GATEWAY_PERMISSION_SNAPSHOT_FAILED,
  GATEWAY_PERMISSION_CATALOG,
  GATEWAY_PERMISSION_CATALOG_MANIFEST,
  GATEWAY_PERMISSION_CATALOG_PAGE,
  type GatewayDiagnosticsChangeResultEvent,
  type GatewayModerateResultEvent,
  type GatewayServerDisconnectedEvent,
  type GatewayServerLinkedEvent,
  type GatewayBedrockStatusReportedEvent,
  type GatewayServerLinkOpeningEvent,
  type GatewayPermissionProviderStatusEvent,
  type GatewayDeploymentAppliedEvent,
  type GatewayDeploymentFailedEvent,
  type GatewayPermissionSnapshotStructuralEvent,
  type GatewayPermissionSnapshotUsersEvent,
  type GatewayPermissionSnapshotFailedEvent,
  type GatewayPermissionCatalogEvent,
  type GatewayPermissionCatalogManifestEvent,
  type GatewayPermissionCatalogPageEvent,
} from "engine/modules/gateway/events/gateway.events.ts";
import {
  HEARTBEAT_DEADLINE_MS,
  HEARTBEAT_INTERVAL_SECONDS,
  HELLO_DEADLINE_MS,
  MAX_FRAME_BYTES,
  NODE_ID,
} from "engine/modules/gateway/gateway.constants.ts";
import { authorizeLocalDevelopmentSession } from "engine/modules/gateway/policies/local-development-session.ts";
import { nodeEnvironment } from "engine/shared/environment/runtime.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

interface LinkConnection {
  connectionId: string;
  serverId: string;
  tenantId: string;
  installationId: string;
  socket: WebSocket;
  remoteIp: string | null;
  directPeerAddress: string | null;
  sessionId: string | null;
  helloReceived: boolean;
  bedrockStatusWarned?: boolean;
  helloTimer?: ReturnType<typeof setTimeout>;
  heartbeatTimer?: ReturnType<typeof setInterval>;
  runtimeCapabilities: Set<string>;
  localDevelopment: boolean;
}

type LiveFrameHandler = (conn: LinkConnection, frame: InboundGatewayFrame) => Promise<void>;

const DEPLOYMENT_ACK_STATUS: Record<string, "deferred" | "staged" | "applied" | "failed"> = {
  "deployment.deferred": "deferred",
  "deployment.staged": "staged",
  "deployment.applied": "applied",
  "deployment.failed": "failed",
};

function relayFrame<P>(
  parse: (payload: unknown) => P | null,
  apply: (conn: LinkConnection, parsed: P) => Promise<unknown> | void,
): LiveFrameHandler {
  return async (conn, frame) => {
    const parsed = parse(frame.payload);
    if (!parsed) return;
    await apply(conn, parsed);
  };
}

@Injectable()
export class LinkGatewayServer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(LinkGatewayServer.name);
  private wss?: WebSocketServer;
  private upgradeHandler?: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  private readonly connections = new Map<string, LinkConnection>();
  private shuttingDown = false;
  private readonly liveFrameHandlers: ReadonlyMap<string, LiveFrameHandler>;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly ctx: TenantContextService,
    private readonly servers: ServerService,
    private readonly reports: ServerReports,
    private readonly pluginReleases: PluginReleaseService,
    private readonly proof: InstallationProofService,
    private readonly deploymentAcks: DeploymentAckService,
    private readonly deploymentNotices: DeploymentAvailableNoticeService,
    private readonly modulePlanRequirements: ServerModulePlanRequirementsService,
    private readonly linkSessions: LinkSessionService,
    private readonly events: EventEmitter2,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {
    this.liveFrameHandlers = this.buildLiveFrameHandlers();
  }

  onApplicationBootstrap(): void {
    const httpServer = this.adapterHost.httpAdapter?.getHttpServer() as HttpServer | undefined;
    if (!httpServer) {
      this.logger.error("No HTTP server available; /gateway is NOT listening.");
      return;
    }

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_FRAME_BYTES,
    });

    this.upgradeHandler = (req, socket, head) => {
      // Return, don't destroy: socket.io's upgrade listener must still run.
      const path = (req.url ?? "").split("?")[0];
      if (path !== GATEWAY_PATH) return;
      const wss = this.wss;
      if (!wss) {
        socket.destroy();
        return;
      }
      try {
        // Complete the protocol upgrade synchronously. Bun's WebSocket implementation
        // invalidates the upgrade handle once this listener yields to async auth.
        wss.handleUpgrade(req, socket, head, (ws) => {
          const pendingFrames: Buffer[] = [];
          const bufferPendingFrame = (raw: Buffer): void => {
            if (pendingFrames.length === 0) {
              pendingFrames.push(Buffer.from(raw));
              return;
            }
            ws.close(GatewayCloseCode.PROTOCOL_ERROR, "multiple frames received before authentication");
          };
          ws.on("message", bufferPendingFrame);
          void this.authenticateUpgrade(req, ws, pendingFrames, bufferPendingFrame).catch((err: unknown) => {
            const error = err instanceof Error ? err : new Error(String(err));
            this.logger.error(`Gateway upgrade failed unexpectedly: ${error.message}`, error.stack);
            if (ws.readyState === WebSocket.OPEN) {
              ws.close(GatewayCloseCode.GOING_AWAY, "gateway authentication failed");
            } else if (ws.readyState !== WebSocket.CLOSED) {
              ws.terminate();
            }
          });
        });
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        this.logger.error(`Gateway upgrade failed unexpectedly: ${error.message}`, error.stack);
        if (!socket.destroyed) socket.destroy();
      }
    };
    httpServer.on("upgrade", this.upgradeHandler);

    this.bus.onLocalDelivery((serverId, frame) => Promise.resolve(this.deliverLocally(serverId, frame)));

    this.logger.log(
      `Link gateway listening on ${GATEWAY_PATH} (protocol v${GATEWAY_PROTOCOL_VERSION}, node ${NODE_ID})`,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    this.shuttingDown = true;
    const open = Array.from(this.connections.values());
    if (open.length > 0) {
      this.logger.log(`Draining ${open.length} link(s) before shutdown.`);
    }
    for (const conn of open) {
      this.closeSocket(conn, GatewayCloseCode.GOING_AWAY, "engine shutting down");
    }
    // Let the close frames leave the socket, or plugins see 1006.
    if (open.length > 0) await new Promise((r) => setTimeout(r, 100));

    const httpServer = this.adapterHost.httpAdapter?.getHttpServer() as HttpServer | undefined;
    if (httpServer && this.upgradeHandler) {
      httpServer.off("upgrade", this.upgradeHandler);
    }

    // `close()` waits for every client, and a peer that never answers the close handshake never will.
    if (this.wss) {
      for (const client of this.wss.clients) {
        if (client.readyState !== WebSocket.CLOSED) client.terminate();
      }
      this.wss.close();
    }
  }

  private async authenticateUpgrade(
    req: IncomingMessage,
    socket: WebSocket,
    pendingFrames: Buffer[],
    bufferPendingFrame: (raw: Buffer) => void,
  ): Promise<void> {
    const refuse = (code: number, reason: string) => this.refuseSocket(socket, code, reason);

    if (this.shuttingDown) {
      return refuse(GatewayCloseCode.GOING_AWAY, "engine is draining");
    }

    const declared = req.headers["x-theatron-protocol"];
    if (typeof declared === "string" && declared.trim() !== "") {
      if (Number(declared) !== GATEWAY_PROTOCOL_VERSION) {
        this.logger.warn(
          `Refused link: plugin declared protocol v${declared}, engine speaks ` +
            `v${GATEWAY_PROTOCOL_VERSION}. The jar needs updating.`,
        );
        return refuse(
          GatewayCloseCode.PROTOCOL_VERSION_MISMATCH,
          `engine speaks protocol v${GATEWAY_PROTOCOL_VERSION}`,
        );
      }
    }

    let serverId: string;
    let tenantId: string;
    let installationId: string;
    try {
      const verified = await this.proof.verify({
        headers: req.headers,
        method: "GET",
        path: req.url ?? GATEWAY_PATH,
        rawBody: Buffer.alloc(0),
      });
      serverId = verified.token.serverId;
      tenantId = verified.token.tenantId;
      installationId = verified.installation.id;
    } catch (err) {
      this.logger.warn(`Refused link: ${(err as Error).message}`);
      return refuse(GatewayCloseCode.UNAUTHORIZED, "invalid credential");
    }

    const server = await this.ctx.runAs(tenantId, undefined, () => this.servers.findById(serverId));
    if (!server || !server.active) {
      this.logger.warn(`Refused link: server ${serverId} is not active.`);
      return refuse(GatewayCloseCode.SERVER_INACTIVE, "server is not active");
    }

    socket.off("message", bufferPendingFrame);
    if (socket.readyState !== WebSocket.OPEN) return;
    this.onConnected(
      socket,
      {
        serverId,
        tenantId,
        installationId,
        serverName: server.name,
        remoteIp: remoteIpOf(req),
        directPeerAddress: req.socket.remoteAddress?.slice(0, 64) ?? null,
      },
      pendingFrames,
    );
  }

  private refuseSocket(socket: WebSocket, code: number, reason: string): void {
    socket.close(code, reason);
  }

  private onConnected(
    socket: WebSocket,
    info: {
      serverId: string;
      tenantId: string;
      installationId: string;
      serverName: string;
      remoteIp: string | null;
      directPeerAddress: string | null;
    },
    pendingFrames: Buffer[] = [],
  ): void {
    const conn: LinkConnection = {
      connectionId: randomUUID(),
      serverId: info.serverId,
      tenantId: info.tenantId,
      installationId: info.installationId,
      socket,
      remoteIp: info.remoteIp,
      directPeerAddress: info.directPeerAddress,
      sessionId: null,
      helloReceived: false,
      runtimeCapabilities: new Set(),
      localDevelopment: false,
    };
    this.connections.set(conn.connectionId, conn);

    conn.helloTimer = setTimeout(() => {
      if (!conn.helloReceived) {
        this.logger.warn(`Server ${conn.serverId} opened a socket but never sent link.hello; closing.`);
        this.closeSocket(conn, GatewayCloseCode.PROTOCOL_ERROR, "link.hello not received");
      }
    }, HELLO_DEADLINE_MS);

    socket.on("message", (raw: Buffer) => {
      void this.onMessage(conn, info.serverName, raw);
    });
    socket.on("close", (code: number, reason: Buffer) => {
      void this.onClosed(conn, code, reason.toString().slice(0, 160) || null);
    });
    socket.on("error", (err: Error) => {
      this.logger.warn(`Socket error for server ${conn.serverId}: ${err.message}`);
    });
    for (const raw of pendingFrames) {
      void this.onMessage(conn, info.serverName, raw);
    }
  }

  private async onMessage(conn: LinkConnection, serverName: string, raw: Buffer): Promise<void> {
    let frame: InboundGatewayFrame;
    try {
      frame = parseInboundGatewayFrame(raw, MAX_FRAME_BYTES);
    } catch (err) {
      this.logger.warn(`Malformed frame from server ${conn.serverId}: ${(err as Error).message}`);
      this.closeSocket(conn, GatewayCloseCode.PROTOCOL_ERROR, "malformed frame");
      return;
    }

    if (frame.v !== GATEWAY_PROTOCOL_VERSION) {
      this.logger.warn(
        `Server ${conn.serverId} sent a v${frame.v} frame; engine speaks ` +
          `v${GATEWAY_PROTOCOL_VERSION}. Closing — the plugin jar needs updating.`,
      );
      this.closeSocket(
        conn,
        GatewayCloseCode.PROTOCOL_VERSION_MISMATCH,
        `engine speaks protocol v${GATEWAY_PROTOCOL_VERSION}`,
      );
      return;
    }

    if (frame.type === "link.hello") {
      await this.onHelloFrame(conn, serverName, frame);
      return;
    }
    if (frame.type === "link.heartbeat") {
      await this.onHeartbeatFrame(conn, frame);
      return;
    }
    const handler = this.liveFrameHandlers.get(frame.type);
    if (!handler) {
      this.logger.debug(`Ignoring unexpected frame type "${frame.type}" from server ${conn.serverId}.`);
      return;
    }
    if (!conn.helloReceived) return;
    await handler(conn, frame);
  }

  private async onHelloFrame(conn: LinkConnection, serverName: string, frame: InboundGatewayFrame): Promise<void> {
    const hello = parseLinkHello(frame.payload);
    if (!hello) {
      this.closeSocket(conn, GatewayCloseCode.PROTOCOL_ERROR, "malformed link.hello");
      return;
    }
    this.warnInvalidBedrockStatus(conn, frame.payload);
    await this.onHello(conn, serverName, hello);
  }

  private async onHeartbeatFrame(conn: LinkConnection, frame: InboundGatewayFrame): Promise<void> {
    const heartbeat = parseLinkHeartbeat(frame.payload);
    if (!heartbeat) {
      this.closeSocket(conn, GatewayCloseCode.PROTOCOL_ERROR, "malformed link.heartbeat");
      return;
    }
    this.warnInvalidBedrockStatus(conn, frame.payload);
    await this.onHeartbeat(conn, heartbeat);
  }

  private buildLiveFrameHandlers(): ReadonlyMap<string, LiveFrameHandler> {
    const handlers = new Map<string, LiveFrameHandler>([
      [
        "player.positions",
        relayFrame(parsePlayerPositions, (conn, payload) =>
          this.registry.setPositions(conn.serverId, conn.connectionId, payload.players),
        ),
      ],
      [
        "npc.positions",
        relayFrame(parseNpcPositions, (conn, payload) =>
          this.registry.setNpcPositions(conn.serverId, conn.connectionId, payload.npcs),
        ),
      ],
      [
        "map.viewport.start",
        relayFrame(parseMapViewportStart, (conn, start) =>
          this.registry.startMapViewport(conn.serverId, conn.connectionId, start),
        ),
      ],
      [
        "map.viewport.tile",
        relayFrame(parseMapViewportTile, (conn, chunk) =>
          this.registry.putMapViewportTile(conn.serverId, conn.connectionId, chunk),
        ),
      ],
      [
        "map.viewport.complete",
        relayFrame(parseMapViewportComplete, (conn, complete) =>
          this.registry.completeMapViewport(conn.serverId, conn.connectionId, complete),
        ),
      ],
      [
        "map.viewport.rejected",
        relayFrame(parseMapViewportRejected, (conn, rejected) =>
          this.registry.rejectMapViewport(conn.serverId, conn.connectionId, rejected),
        ),
      ],
      [
        "world.catalog",
        relayFrame(parseWorldCatalog, (conn, catalog) =>
          this.registry.setWorldCatalog(conn.serverId, conn.connectionId, catalog),
        ),
      ],
      [
        "region.catalog",
        relayFrame(parseRegionCatalog, (conn, catalog) =>
          this.registry.setRegionCatalog(conn.serverId, conn.connectionId, catalog),
        ),
      ],
      [
        "region.catalog.unavailable",
        relayFrame(parseRegionCatalogUnavailable, (conn, unavailable) =>
          this.registry.setRegionCatalogUnavailable(conn.serverId, conn.connectionId, unavailable),
        ),
      ],
      [
        "region.catalog.not-modified",
        relayFrame(parseRegionCatalogNotModified, (conn, unchanged) =>
          this.registry.settleRegionCatalogNotModified(conn.serverId, conn.connectionId, unchanged),
        ),
      ],
      ["player.inventory", (conn, frame) => this.onPlayerInventory(conn, frame)],
      [
        "placeholder.suggestions.page",
        relayFrame(parsePlaceholderSuggestionsPage, (conn, page) =>
          this.registry.setPlaceholderSuggestionsPage(conn.serverId, conn.connectionId, page),
        ),
      ],
      [
        "placeholder.suggestions.unavailable",
        relayFrame(parsePlaceholderSuggestionsUnavailable, (conn, unavailable) =>
          this.registry.setPlaceholderSuggestionsUnavailable(conn.serverId, conn.connectionId, unavailable),
        ),
      ],
      [
        "diagnostics.log.snapshot",
        relayFrame(parseDiagnosticsLogSnapshot, (conn, snapshot) =>
          this.registry.setDiagnosticsLogSnapshot(conn.serverId, conn.connectionId, snapshot),
        ),
      ],
      [
        "diagnostics.files.page",
        relayFrame(parseDiagnosticsFilesPage, (conn, page) =>
          this.registry.setDiagnosticsFilesPage(conn.serverId, conn.connectionId, page),
        ),
      ],
      [
        "diagnostics.unavailable",
        relayFrame(parseDiagnosticsUnavailable, (conn, unavailable) =>
          this.registry.setDiagnosticsUnavailable(conn.serverId, conn.connectionId, unavailable),
        ),
      ],
      [
        "diagnostics.file.content",
        relayFrame(parseDiagnosticsFileContent, (conn, content) =>
          this.registry.setDiagnosticsFileContent(conn.serverId, conn.connectionId, content),
        ),
      ],
      [
        "diagnostics.backups.list",
        relayFrame(parseDiagnosticsBackupsList, (conn, list) =>
          this.registry.setDiagnosticsBackupsList(conn.serverId, conn.connectionId, list),
        ),
      ],
      [
        "diagnostics.change.preview",
        relayFrame(parseDiagnosticsChangePreview, (conn, preview) =>
          this.registry.setDiagnosticsChangePreview(conn.serverId, conn.connectionId, preview),
        ),
      ],
      [
        "diagnostics.change.result",
        relayFrame(parseDiagnosticsChangeResult, (conn, result) => {
          this.events.emit(GATEWAY_DIAGNOSTICS_CHANGE_RESULT, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            result,
          } satisfies GatewayDiagnosticsChangeResultEvent);
        }),
      ],
      [
        "player.moderate.result",
        relayFrame(parsePlayerModerateResult, (conn, result) => {
          this.events.emit(GATEWAY_MODERATE_RESULT, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            intentId: result.intentId,
            ok: result.ok,
            error: result.error,
            outcome: result.outcome,
            from: result.from,
            to: result.to,
          } satisfies GatewayModerateResultEvent);
        }),
      ],
      [
        "map.render.result",
        relayFrame(parseMapRenderResult, (conn, result) => {
          this.events.emit(GATEWAY_MODERATE_RESULT, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            intentId: result.intentId,
            ok: result.ok,
            error: result.error,
          } satisfies GatewayModerateResultEvent);
        }),
      ],
      [
        "story.variables.reset.result",
        relayFrame(parseStoryVariablesResetResult, (conn, result) => {
          this.events.emit(GATEWAY_MODERATE_RESULT, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            intentId: result.intentId,
            ok: result.ok,
            error: result.error,
            outcome: result.outcome,
          } satisfies GatewayModerateResultEvent);
        }),
      ],
      [
        "content.capabilities",
        (conn, frame) =>
          this.recordCapabilityCatalog(
            conn,
            parseContentCapabilityCatalog(frame.payload),
            "content capability",
            (data) => this.reports.recordContentCapabilities(conn.serverId, data),
          ),
      ],
      [
        "npc.capabilities",
        (conn, frame) =>
          this.recordCapabilityCatalog(conn, parseNpcCapabilityCatalog(frame.payload), "NPC capability", (data) =>
            this.reports.recordNpcCapabilities(conn.serverId, data),
          ),
      ],
      [
        "permission.provider.status",
        relayFrame(parsePermissionProviderStatus, (conn, status) => {
          this.events.emit(GATEWAY_PERMISSION_PROVIDER_STATUS, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            status,
          } satisfies GatewayPermissionProviderStatusEvent);
        }),
      ],
      [
        "permission.snapshot.structural",
        relayFrame(parsePermissionSnapshotStructural, (conn, value) => {
          this.events.emit(GATEWAY_PERMISSION_SNAPSHOT_STRUCTURAL, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            ...value,
          } satisfies GatewayPermissionSnapshotStructuralEvent);
        }),
      ],
      [
        "permission.snapshot.users",
        relayFrame(parsePermissionSnapshotUsers, (conn, value) => {
          this.events.emit(GATEWAY_PERMISSION_SNAPSHOT_USERS, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            ...value,
          } satisfies GatewayPermissionSnapshotUsersEvent);
        }),
      ],
      [
        "permission.snapshot.failed",
        relayFrame(parsePermissionSnapshotFailed, (conn, value) => {
          this.events.emit(GATEWAY_PERMISSION_SNAPSHOT_FAILED, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            ...value,
          } satisfies GatewayPermissionSnapshotFailedEvent);
        }),
      ],
      [
        "permission.catalog",
        relayFrame(parsePermissionCatalog, (conn, value) => {
          this.events.emit(GATEWAY_PERMISSION_CATALOG, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            ...value,
          } satisfies GatewayPermissionCatalogEvent);
        }),
      ],
      [
        "permission.catalog.manifest",
        relayFrame(parsePermissionCatalogManifest, (conn, value) => {
          this.events.emit(GATEWAY_PERMISSION_CATALOG_MANIFEST, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            ...value,
          } satisfies GatewayPermissionCatalogManifestEvent);
        }),
      ],
      [
        "permission.catalog.page",
        relayFrame(parsePermissionCatalogPage, (conn, value) => {
          this.events.emit(GATEWAY_PERMISSION_CATALOG_PAGE, {
            tenantId: conn.tenantId,
            serverId: conn.serverId,
            ...value,
          } satisfies GatewayPermissionCatalogPageEvent);
        }),
      ],
    ]);
    for (const type of Object.keys(DEPLOYMENT_ACK_STATUS)) {
      handlers.set(type, (conn, frame) => this.onDeploymentAck(conn, frame));
    }
    return handlers;
  }

  private async onDeploymentAck(conn: LinkConnection, frame: InboundGatewayFrame): Promise<void> {
    const ack = parseDeploymentAck(frame.payload);
    const status = DEPLOYMENT_ACK_STATUS[frame.type];
    if (!ack || !status) return;
    const changed = await this.deploymentAcks.acknowledge(
      {
        id: conn.installationId,
        tenantId: conn.tenantId,
        serverId: conn.serverId,
      },
      status,
      ack,
    );
    if (changed && frame.type === "deployment.applied") {
      this.events.emit(GATEWAY_DEPLOYMENT_APPLIED, {
        tenantId: conn.tenantId,
        serverId: conn.serverId,
        deliveryId: ack.deliveryId,
      } satisfies GatewayDeploymentAppliedEvent);
    }
    if (changed && frame.type === "deployment.failed") {
      this.events.emit(GATEWAY_DEPLOYMENT_FAILED, {
        tenantId: conn.tenantId,
        serverId: conn.serverId,
        deliveryId: ack.deliveryId,
        reasonCode: ack.reasonCode,
      } satisfies GatewayDeploymentFailedEvent);
    }
  }

  private async onPlayerInventory(conn: LinkConnection, frame: InboundGatewayFrame): Promise<void> {
    const inv = parsePlayerInventory(frame.payload);
    if (!inv) {
      this.logger.warn(
        `Dropped malformed player.inventory from server ${conn.serverId}: ` +
          `${describePayloadParseError("player.inventory", frame.payload) ?? "invalid payload"}.`,
      );
      return;
    }
    await this.registry.setInventory(conn.serverId, conn.connectionId, inv.uuid, inv);
  }

  private async recordCapabilityCatalog<T>(
    conn: LinkConnection,
    parsed: CatalogParseResult<T>,
    label: string,
    record: (data: T) => Promise<unknown>,
  ): Promise<void> {
    if (!parsed.success) {
      this.logger.warn(`Server ${conn.serverId} sent an invalid ${label} catalog; ignored: ${parsed.reason}`);
      return;
    }
    await this.ctx.runAs(conn.tenantId, undefined, () => record(parsed.data));
  }

  private async onHello(conn: LinkConnection, serverName: string, hello: LinkHello): Promise<void> {
    if (conn.helloReceived) {
      this.logger.warn(`Server ${conn.serverId} sent link.hello twice; closing.`);
      this.closeSocket(conn, GatewayCloseCode.PROTOCOL_ERROR, "duplicate link.hello");
      return;
    }
    conn.helloReceived = true;
    if (conn.helloTimer) clearTimeout(conn.helloTimer);

    const now = new Date();
    conn.runtimeCapabilities = new Set(hello.runtimeCapabilities ?? []);
    if (!conn.runtimeCapabilities.has(PROTECTED_RUNTIME_CAPABILITY)) {
      this.logger.warn(
        `Server ${conn.serverId} linked with plugin ${hello.pluginVersion}, but protected runtime ` +
          `support is required after the cutover.`,
      );
      this.closeSocket(conn, GatewayCloseCode.REQUIRED_UPDATE, "update Theatron plugin and re-link from Studio");
      return;
    }
    conn.localDevelopment = authorizeLocalDevelopmentSession({
      nodeEnv: nodeEnvironment(),
      directPeerAddress: conn.directPeerAddress,
      runtimeCapabilities: conn.runtimeCapabilities,
    });
    if (conn.runtimeCapabilities.has(LOCAL_DEVELOPMENT_CAPABILITY) && !conn.localDevelopment) {
      this.logger.warn(
        `Server ${conn.serverId} requested local development outside an authorized development loopback session; ignoring.`,
      );
      conn.runtimeCapabilities.delete(LOCAL_DEVELOPMENT_CAPABILITY);
    }
    const acceptedHello = {
      ...hello,
      runtimeCapabilities: [...conn.runtimeCapabilities].sort(compareCodeUnits),
    };

    const displaced = await this.registry.register({
      serverId: conn.serverId,
      tenantId: conn.tenantId,
      installationId: conn.installationId,
      connectionId: conn.connectionId,
      nodeId: NODE_ID,
      connectedAt: now,
      lastHeartbeatAt: now,
      pluginVersion: hello.pluginVersion,
      pluginTarget: hello.pluginTarget,
      minecraftVersion: hello.minecraftVersion,
      runtimeCapabilities: acceptedHello.runtimeCapabilities,
      localDevelopment: conn.localDevelopment,
      moduleHealth: hello.moduleHealth,
      onlinePlayers: hello.onlinePlayers,
    });
    if (displaced && displaced.nodeId === NODE_ID) {
      const old = this.connections.get(displaced.connectionId);
      if (old) {
        this.closeSocket(old, GatewayCloseCode.SUPERSEDED, "a newer link took over");
      }
    }

    conn.sessionId = await this.linkSessions.open({
      serverId: conn.serverId,
      tenantId: conn.tenantId,
      installationId: conn.installationId,
      hello: acceptedHello,
      remoteIp: conn.remoteIp,
    });
    if (!conn.sessionId) {
      this.closeSocket(conn, 1011, "runtime session could not be persisted");
      return;
    }

    if (!conn.localDevelopment) {
      await withTimeout(
        this.events.emitAsync(GATEWAY_SERVER_LINK_OPENING, {
          tenantId: conn.tenantId,
          serverId: conn.serverId,
        } satisfies GatewayServerLinkOpeningEvent),
        LINK_OPENING_TIMEOUT_MS,
      ).catch((err: Error) =>
        this.logger.warn(`Link-opening listeners for server ${conn.serverId} did not settle: ${err.message}`),
      );
    }

    let update: PluginUpdateNotice = {};
    let modulePlanResolutionSucceeded = false;
    if (conn.localDevelopment) {
      try {
        update = await withTimeout(
          (async () =>
            this.pluginReleases.resolveLocalLinkPayload({
              minecraftVersion: hello.minecraftVersion,
              installedTarget: hello.pluginTarget,
              bedrock: (await this.modulePlanRequirements.forServer(conn.tenantId, conn.serverId)).bedrock,
            }))(),
          RESOLVE_LINK_UPDATE_TIMEOUT_MS,
        );
      } catch (err) {
        this.logger.error(
          `Reading the checkout's provider pins for server ${conn.serverId} failed; link.ready sent ` +
            `without them: ${(err as Error).message}`,
        );
      }
      modulePlanResolutionSucceeded = true;
    } else
      try {
        update = await withTimeout(
          (async () => {
            const moduleRequirements = await this.modulePlanRequirements.forServer(conn.tenantId, conn.serverId);
            return this.pluginReleases.resolveLinkPayload({
              minecraftVersion: hello.minecraftVersion,
              installedPluginVersion: hello.pluginVersion,
              installedTarget: hello.pluginTarget,
              protocol: GATEWAY_PROTOCOL_VERSION,
              ...moduleRequirements,
            });
          })(),
          RESOLVE_LINK_UPDATE_TIMEOUT_MS,
        );
        modulePlanResolutionSucceeded = true;
      } catch (err) {
        this.logger.warn(
          `Resolving plugin update for server ${conn.serverId} failed or timed out; link.ready sent ` +
            `without it: ${(err as Error).message}`,
        );
      }

    const pendingDeployment = modulePlanResolutionSucceeded ? await this.deploymentNoticeForLink(conn) : undefined;
    const runtimeDistributionReady = conn.localDevelopment || update.modulePlan?.state === "ready";
    if (pendingDeployment && !runtimeDistributionReady) {
      const failure = modulePlanFailure(update, hello.minecraftVersion);
      await this.deploymentAcks.acknowledge(
        {
          id: conn.installationId,
          tenantId: conn.tenantId,
          serverId: conn.serverId,
        },
        "failed",
        {
          deliveryId: pendingDeployment.deliveryId,
          runtimeSnapshotContentHash: pendingDeployment.runtimeSnapshotContentHash,
          reasonCode: failure.code,
          message: failure.message,
        },
      );
    }
    const deployment = runtimeDistributionReady ? pendingDeployment : null;
    this.send(conn, "link.ready", {
      sessionId: conn.sessionId,
      serverId: conn.serverId,
      serverName,
      connectedAt: now.toISOString(),
      heartbeatIntervalSeconds: HEARTBEAT_INTERVAL_SECONDS,
      ...update,
      ...(deployment ? { deployment } : {}),
    });
    this.send(conn, "content.capabilities.request", {});
    this.send(conn, "npc.capabilities.request", {});
    this.send(conn, "permission.provider.status.request", {});
    this.send(conn, "permission.catalog.request", { requestId: randomUUID() });

    conn.heartbeatTimer = setInterval(() => {
      void this.enforceHeartbeat(conn);
    }, HEARTBEAT_DEADLINE_MS);

    this.logger.log(
      `Server ${conn.serverId} ("${serverName}") linked — plugin ${hello.pluginVersion}, ` +
        `Minecraft ${hello.minecraftVersion} (${hello.serverBrand}), ` +
        `${hello.onlinePlayers} player(s) online.`,
    );

    this.events.emit(GATEWAY_SERVER_LINKED, {
      tenantId: conn.tenantId,
      serverId: conn.serverId,
      installationId: conn.installationId,
    } satisfies GatewayServerLinkedEvent);
    this.announceBedrockStatus(conn, hello.moduleHealth);
  }

  private warnInvalidBedrockStatus(conn: LinkConnection, payload: unknown): void {
    if (conn.bedrockStatusWarned) return;
    const reason = invalidBedrockStatus(payload);
    if (!reason) return;
    conn.bedrockStatusWarned = true;
    this.logger.warn(`Server ${conn.serverId} reported an invalid Bedrock status; ignored for this link: ${reason}`);
  }

  private announceBedrockStatus(conn: LinkConnection, moduleHealth: LinkHello["moduleHealth"]): void {
    if (!moduleHealth?.bedrock) return;
    this.events.emit(GATEWAY_BEDROCK_STATUS_REPORTED, {
      tenantId: conn.tenantId,
      serverId: conn.serverId,
      status: moduleHealth.bedrock,
    } satisfies GatewayBedrockStatusReportedEvent);
  }

  private async onHeartbeat(conn: LinkConnection, beat: LinkHeartbeat): Promise<void> {
    if (!conn.helloReceived) {
      this.logger.warn(`Server ${conn.serverId} heartbeat before link.hello; closing.`);
      this.closeSocket(conn, GatewayCloseCode.PROTOCOL_ERROR, "heartbeat before hello");
      return;
    }

    await this.registry.touch(conn.serverId, conn.connectionId, {
      onlinePlayers: beat?.onlinePlayers,
      tps: beat?.tps,
      moduleHealth: beat?.moduleHealth,
    });
    this.announceBedrockStatus(conn, beat?.moduleHealth);

    if (conn.sessionId) {
      await this.linkSessions.heartbeat(conn.sessionId, conn.tenantId);
    }
    this.send(conn, "link.heartbeat.ack", { at: new Date().toISOString() });
  }

  private async enforceHeartbeat(conn: LinkConnection): Promise<void> {
    const session = await this.registry.get(conn.serverId);
    if (!session || session.connectionId !== conn.connectionId) {
      this.closeSocket(conn, GatewayCloseCode.SUPERSEDED, "no longer the active link");
      return;
    }
    if (Date.now() - session.lastHeartbeatAt.getTime() > HEARTBEAT_DEADLINE_MS) {
      this.logger.warn(`Server ${conn.serverId} missed the heartbeat deadline; closing the link.`);
      this.closeSocket(conn, GatewayCloseCode.HEARTBEAT_TIMEOUT, "heartbeat timeout");
    }
  }

  private async onClosed(conn: LinkConnection, code: number, reason: string | null): Promise<void> {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    if (conn.heartbeatTimer) clearInterval(conn.heartbeatTimer);
    this.connections.delete(conn.connectionId);

    const wasActive = await this.registry.unregister(conn.serverId, conn.connectionId);
    if (!wasActive) {
      this.logger.debug(`Close of superseded connection ${conn.connectionId} for server ${conn.serverId}.`);
      return;
    }

    await this.linkSessions.close({
      sessionId: conn.sessionId,
      serverId: conn.serverId,
      tenantId: conn.tenantId,
      at: new Date(),
      closeCode: code,
      closeReason: reason,
    });
    this.events.emit(GATEWAY_SERVER_DISCONNECTED, {
      tenantId: conn.tenantId,
      serverId: conn.serverId,
    } satisfies GatewayServerDisconnectedEvent);
    this.logger.log(`Server ${conn.serverId} unlinked (code ${code}).`);
  }

  private deliverLocally(serverId: string, frame: GatewayFrame): boolean {
    for (const conn of this.connections.values()) {
      if (conn.serverId !== serverId || !conn.helloReceived) continue;
      if (conn.socket.readyState !== WebSocket.OPEN) continue;
      if (frame.type === "deployment.available" && !this.supportsProtectedRuntime(conn)) continue;
      conn.socket.send(JSON.stringify(frame));
      return true;
    }
    return false;
  }

  private send(conn: LinkConnection, type: GatewayFrameType, payload: unknown): void {
    if (conn.socket.readyState !== WebSocket.OPEN) return;
    const frame: GatewayFrame = {
      v: GATEWAY_PROTOCOL_VERSION,
      id: randomUUID(),
      type,
      ts: new Date().toISOString(),
      payload,
    };
    conn.socket.send(JSON.stringify(frame));
  }

  private async deploymentNoticeForLink(conn: LinkConnection) {
    if (!this.supportsProtectedRuntime(conn)) return undefined;
    try {
      return await withTimeout(
        this.deploymentNotices.latestForInstallationIdentity({
          tenantId: conn.tenantId,
          serverId: conn.serverId,
          installationId: conn.installationId,
        }),
        RESOLVE_LINK_UPDATE_TIMEOUT_MS,
      );
    } catch (err) {
      this.logger.warn(
        `Resolving deployment notice for server ${conn.serverId} failed or timed out; link.ready sent ` +
          `without it: ${(err as Error).message}`,
      );
      return undefined;
    }
  }

  private supportsProtectedRuntime(conn: LinkConnection): boolean {
    return conn.runtimeCapabilities.has(PROTECTED_RUNTIME_CAPABILITY);
  }

  async closeServerLink(serverId: string): Promise<void> {
    const session = await this.registry.get(serverId);
    if (!session) return;
    const conn = this.connections.get(session.connectionId);
    if (!conn) return;
    this.logger.log(`Closing link for server ${serverId}: server deactivated.`);
    this.closeSocket(conn, GatewayCloseCode.SERVER_INACTIVE, "server deactivated");
  }

  private closeSocket(conn: LinkConnection, code: number, reason: string): void {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    if (conn.heartbeatTimer) clearInterval(conn.heartbeatTimer);
    if (conn.socket.readyState === WebSocket.OPEN || conn.socket.readyState === WebSocket.CONNECTING) {
      // `terminate` sends no close frame; the plugin would see 1006.
      conn.socket.close(code, reason);
    }
  }
}

function modulePlanFailure(notice: PluginUpdateNotice, minecraftVersion: string): { code: string; message: string } {
  if (notice.modulePlan?.state === "conflict") {
    return {
      code: notice.modulePlan.code,
      message: notice.modulePlan.message,
    };
  }
  return {
    code: "module-plan-unavailable",
    message: `No certified release contains the module plan for Paper ${minecraftVersion}.`,
  };
}

const RESOLVE_LINK_UPDATE_TIMEOUT_MS = 2_000;

const LINK_OPENING_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms).unref?.()),
  ]);
}

function remoteIpOf(req: IncomingMessage): string | null {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return (forwarded.split(",")[0] ?? "").trim().slice(0, 64);
  }
  return req.socket.remoteAddress?.slice(0, 64) ?? null;
}
