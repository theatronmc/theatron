import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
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
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { PluginReleaseService } from "../../CORE_MODULE/services/plugin-release.service.ts";
import { InstallationProofService } from "../services/installation-proof.service.ts";
import { DeploymentAckService } from "../services/deployment-ack.service.ts";
import { DeploymentAvailableNoticeService } from "../services/deployment-available-notice.service.ts";
import { ServerModulePlanRequirementsService } from "../services/server-module-plan-requirements.service.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type SessionRegistry,
} from "../ports/session-registry.port.ts";
import { LinkSessionService } from "../services/link-session.service.ts";
import {
  parseContentCapabilityCatalog,
  parseNpcCapabilityCatalog,
} from "../parsers/capability-catalog.parser.ts";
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
} from "../parsers/gateway-inbound.parser.ts";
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
} from "../events/gateway.events.ts";
import {
  HEARTBEAT_DEADLINE_MS,
  HEARTBEAT_INTERVAL_SECONDS,
  HELLO_DEADLINE_MS,
  MAX_FRAME_BYTES,
  NODE_ID,
} from "../gateway.constants.ts";
import { authorizeLocalDevelopmentSession } from "../policies/local-development-session.ts";

/** Per-socket state. Lives only as long as the socket does. */
interface LinkConnection {
  connectionId: string;
  serverId: string;
  tenantId: string;
  installationId: string;
  socket: WebSocket;
  /** Diagnostic only — recorded on the session row, never an authorization input. */
  remoteIp: string | null;
  /** The TCP peer itself. Unlike remoteIp, this excludes forwarded headers and may authorize dev mode. */
  directPeerAddress: string | null;
  /** `null` until `link.hello` arrives — a socket is not a link until it identifies itself. */
  sessionId: string | null;
  helloReceived: boolean;
  /** Set once an invalid `moduleHealth.bedrock` has been logged: one warn per socket, not per beat. */
  bedrockStatusWarned?: boolean;
  helloTimer?: ReturnType<typeof setTimeout>;
  heartbeatTimer?: ReturnType<typeof setInterval>;
  runtimeCapabilities: Set<string>;
  localDevelopment: boolean;
}

/**
 * `/gateway` — the one door a Minecraft server knocks on (ADR-0010).
 *
 * ## Why this is not a Nest `@WebSocketGateway`
 *
 * Nest's WebSocket abstraction is bound to ONE adapter for the whole application, and
 * this engine already runs socket.io on the legacy `/servers` namespace. Two protocols
 * cannot share one adapter, so this attaches to the HTTP server directly: a `ws` server
 * in `noServer` mode plus an `upgrade` listener that claims exactly `GATEWAY_PATH` and
 * ignores everything else, leaving socket.io's own listener to claim its path.
 *
 * That coexistence needs `destroyUpgrade: false` on socket.io or these sockets are killed
 * one second after connecting — see `TheatronIoAdapter`, which is where the measurement
 * and the reasoning live.
 *
 * ## Fail-closed, and what "closed" means on a socket
 *
 * The engine's global `APP_GUARD`s never see this code: there is no Nest request to
 * guard. Authentication is therefore explicit, and it runs to completion BEFORE the
 * handshake is accepted — the credential is verified and the server row re-read while the
 * connection is still an upgrade request.
 *
 * A refusal, however, is delivered as a WebSocket CLOSE CODE rather than an HTTP status,
 * and that is forced by the runtime: **under Bun, bytes written to the socket from a
 * `node:http` `upgrade` event never reach the client.** Every variant was measured —
 * `end(body)`, `write` then `end`, `write` then `destroy`, and a write from the write
 * callback — and all five produce a bare connection close with no reply. A refusal
 * written that way arrives at the plugin as an unexplained network error, which is
 * indistinguishable from a flaky link and would send an operator hunting their firewall
 * instead of re-pairing.
 *
 * So the handshake is completed and the socket is closed immediately with an application
 * code. The cost is one WebSocket handshake for a caller who is about to be refused. The
 * benefit is that everything the plugin must branch on speaks ONE vocabulary — close
 * codes — instead of an HTTP status for pre-connection failures and a close code for
 * post-connection ones.
 *
 * ## Every close code is a decision the plugin acts on
 *
 * `GATEWAY_TERMINAL_CLOSE_CODES` tells the plugin when to STOP reconnecting. A revoked
 * credential that answered with a generic close would produce a plugin reconnecting
 * forever against an engine that will never accept it — the plugin turning itself into a
 * denial-of-service against us, one customer at a time.
 */
@Injectable()
export class LinkGatewayServer
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(LinkGatewayServer.name);
  private wss?: WebSocketServer;
  private upgradeHandler?: (
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => void;
  /** Keyed by `connectionId`, NOT by `serverId` — a reconnect must not evict its successor. */
  private readonly connections = new Map<string, LinkConnection>();
  private shuttingDown = false;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly ctx: TenantContextService,
    private readonly servers: ServerRepository,
    private readonly pluginReleases: PluginReleaseService,
    private readonly proof: InstallationProofService,
    private readonly deploymentAcks: DeploymentAckService,
    private readonly deploymentNotices: DeploymentAvailableNoticeService,
    private readonly modulePlanRequirements: ServerModulePlanRequirementsService,
    private readonly linkSessions: LinkSessionService,
    private readonly events: EventEmitter2,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  // ---- lifecycle ---------------------------------------------------------

  onApplicationBootstrap(): void {
    const httpServer = this.adapterHost.httpAdapter?.getHttpServer() as
      HttpServer | undefined;
    if (!httpServer) {
      this.logger.error("No HTTP server available; /gateway is NOT listening.");
      return;
    }

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_FRAME_BYTES,
    });

    this.upgradeHandler = (req, socket, head) => {
      // Path check first and RETURN (not destroy) on a miss: socket.io's own upgrade
      // listener is on the same server and must still get its turn.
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
            ws.close(
              GatewayCloseCode.PROTOCOL_ERROR,
              "multiple frames received before authentication",
            );
          };
          ws.on("message", bufferPendingFrame);
          void this.authenticateUpgrade(
            req,
            ws,
            pendingFrames,
            bufferPendingFrame,
          ).catch((err: unknown) => {
            const error = err instanceof Error ? err : new Error(String(err));
            this.logger.error(
              `Gateway upgrade failed unexpectedly: ${error.message}`,
              error.stack,
            );
            if (ws.readyState === WebSocket.OPEN) {
              ws.close(GatewayCloseCode.GOING_AWAY, "gateway authentication failed");
            } else if (ws.readyState !== WebSocket.CLOSED) {
              ws.terminate();
            }
          });
        });
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        this.logger.error(
          `Gateway upgrade failed unexpectedly: ${error.message}`,
          error.stack,
        );
        if (!socket.destroyed) socket.destroy();
      }
    };
    httpServer.on("upgrade", this.upgradeHandler);

    // This replica's delivery function. With the in-memory bus it is called directly;
    // with Redis it is called by whichever replica owns the socket.
    this.bus.onLocalDelivery((serverId, frame) =>
      Promise.resolve(this.deliverLocally(serverId, frame)),
    );

    this.logger.log(
      `Link gateway listening on ${GATEWAY_PATH} (protocol v${GATEWAY_PROTOCOL_VERSION}, node ${NODE_ID})`,
    );
  }

  /**
   * Drain on shutdown.
   *
   * Every plugin is told `GOING_AWAY` — a RETRYABLE code — so the fleet reconnects on its
   * own. This is the reason the plugin's backoff must be jittered: without jitter, a
   * rolling restart makes every server in the fleet reconnect at the same millisecond,
   * which is a self-inflicted thundering herd against an engine that has just started.
   */
  async onApplicationShutdown(): Promise<void> {
    this.shuttingDown = true;
    const open = Array.from(this.connections.values());
    if (open.length > 0) {
      this.logger.log(`Draining ${open.length} link(s) before shutdown.`);
    }
    for (const conn of open) {
      this.closeSocket(
        conn,
        GatewayCloseCode.GOING_AWAY,
        "engine shutting down",
      );
    }
    // Give the close frames a moment to leave the socket before the process exits;
    // otherwise every plugin sees a 1006 and logs a network error for a clean restart.
    if (open.length > 0) await new Promise((r) => setTimeout(r, 100));

    const httpServer = this.adapterHost.httpAdapter?.getHttpServer() as
      HttpServer | undefined;
    if (httpServer && this.upgradeHandler) {
      httpServer.off("upgrade", this.upgradeHandler);
    }

    // `close()` waits for every tracked client to go away, and a peer that never answers
    // the close handshake — a crashed server, a dead NAT binding — never will. Without
    // this sweep shutdown hangs on exactly the connections least able to respond to it,
    // turning a rolling restart into a stuck pod.
    if (this.wss) {
      for (const client of this.wss.clients) {
        if (client.readyState !== WebSocket.CLOSED) client.terminate();
      }
      this.wss.close();
    }
  }

  // ---- handshake ---------------------------------------------------------

  /**
   * Authenticate an upgraded but unregistered socket, then establish or refuse the link.
   *
   * The credential is presented as `Authorization: Bearer` on the upgrade request, which
   * is the one channel a non-browser client always controls. It is verified, and then the
   * server row is RE-READ: the token is good for 30 days, so without the read a server
   * deactivated yesterday reconnects today and is published as online.
   */
  private async authenticateUpgrade(
    req: IncomingMessage,
    socket: WebSocket,
    pendingFrames: Buffer[],
    bufferPendingFrame: (raw: Buffer) => void,
  ): Promise<void> {
    const refuse = (code: number, reason: string) =>
      this.refuseSocket(socket, code, reason);

    if (this.shuttingDown) {
      // RETRYABLE: a draining replica behind a load balancer is a normal state, and the
      // plugin should come back rather than give up.
      return refuse(GatewayCloseCode.GOING_AWAY, "engine is draining");
    }

    // An old jar against a new engine is refused here rather than after a frame turns out
    // to be unparseable. The header is optional, so the frame-level `v` check below stays
    // the authority — a plugin that omits it is not rejected, only unhelped.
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

    // NO REQUEST BEHIND THIS, so no ambient tenant frame — `runAs` with the tenant from
    // the verified credential is the entry point (see TenantContextService).
    const server = await this.ctx.runAs(tenantId, undefined, () =>
      this.servers.findById(serverId),
    );
    if (!server || !server.active) {
      this.logger.warn(`Refused link: server ${serverId} is not active.`);
      return refuse(GatewayCloseCode.SERVER_INACTIVE, "server is not active");
    }

    socket.off("message", bufferPendingFrame);
    if (socket.readyState !== WebSocket.OPEN) return;
    this.onConnected(socket, {
      serverId,
      tenantId,
      installationId,
      serverName: server.name,
      remoteIp: remoteIpOf(req),
      directPeerAddress: req.socket.remoteAddress?.slice(0, 64) ?? null,
    }, pendingFrames);
  }

  /**
   * Refuse a connection by completing the handshake and closing with an application code.
   *
   * See the class doc for why this cannot be an HTTP status. The socket is never
   * registered anywhere and no session row is written — it is closed in the accept
   * callback, before it can become a link.
   */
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

    // A socket that authenticated but never identifies itself is not a link. Closing it
    // bounds what one valid credential can hold open.
    conn.helloTimer = setTimeout(() => {
      if (!conn.helloReceived) {
        this.logger.warn(
          `Server ${conn.serverId} opened a socket but never sent link.hello; closing.`,
        );
        this.closeSocket(
          conn,
          GatewayCloseCode.PROTOCOL_ERROR,
          "link.hello not received",
        );
      }
    }, HELLO_DEADLINE_MS);

    socket.on("message", (raw: Buffer) => {
      void this.onMessage(conn, info.serverName, raw);
    });
    socket.on("close", (code: number, reason: Buffer) => {
      void this.onClosed(conn, code, reason.toString().slice(0, 160) || null);
    });
    socket.on("error", (err: Error) => {
      this.logger.warn(
        `Socket error for server ${conn.serverId}: ${err.message}`,
      );
    });
    for (const raw of pendingFrames) {
      void this.onMessage(conn, info.serverName, raw);
    }
  }

  // ---- frames ------------------------------------------------------------

  private async onMessage(
    conn: LinkConnection,
    serverName: string,
    raw: Buffer,
  ): Promise<void> {
    let frame: InboundGatewayFrame;
    try {
      frame = parseInboundGatewayFrame(raw, MAX_FRAME_BYTES);
    } catch (err) {
      this.logger.warn(
        `Malformed frame from server ${conn.serverId}: ${(err as Error).message}`,
      );
      this.closeSocket(
        conn,
        GatewayCloseCode.PROTOCOL_ERROR,
        "malformed frame",
      );
      return;
    }

    // The version refusal. It is a CLOSE, never a best-effort parse: a frame from a
    // protocol we do not know may happen to have the right field names and the wrong
    // meanings, and acting on it is worse than refusing it.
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

    switch (frame.type) {
      case "link.hello": {
        const hello = parseLinkHello(frame.payload);
        if (!hello) {
          this.closeSocket(
            conn,
            GatewayCloseCode.PROTOCOL_ERROR,
            "malformed link.hello",
          );
          return;
        }
        this.warnInvalidBedrockStatus(conn, frame.payload);
        await this.onHello(conn, serverName, hello);
        return;
      }
      case "link.heartbeat": {
        const heartbeat = parseLinkHeartbeat(frame.payload);
        if (!heartbeat) {
          this.closeSocket(
            conn,
            GatewayCloseCode.PROTOCOL_ERROR,
            "malformed link.heartbeat",
          );
          return;
        }
        this.warnInvalidBedrockStatus(conn, frame.payload);
        await this.onHeartbeat(conn, heartbeat);
        return;
      }
      case "player.positions": {
        // Presence, not liveness: it updates where the dots are, not `lastHeartbeatAt`. A
        // socket that has not said hello has no session to attach positions to. Relayed as-is
        // into the volatile registry — the same seam as the map frames (ADR-0028/0030); the
        // widened face/health fields ride through additively, and the web guards each one.
        if (!conn.helloReceived) return;
        const payload = parsePlayerPositions(frame.payload);
        if (!payload) return;
        await this.registry.setPositions(
          conn.serverId,
          conn.connectionId,
          payload.players,
        );
        return;
      }
      case "npc.positions": {
        // Live Citizens NPC positions — the sibling of player.positions (ADR-0030), same seam,
        // same relayed-as-is contract into the volatile registry.
        if (!conn.helloReceived) return;
        const payload = parseNpcPositions(frame.payload);
        if (!payload) return;
        await this.registry.setNpcPositions(
          conn.serverId,
          conn.connectionId,
          payload.npcs,
        );
        return;
      }
      case "deployment.deferred":
      case "deployment.staged":
      case "deployment.applied":
      case "deployment.failed": {
        if (!conn.helloReceived) return;
        const ack = parseDeploymentAck(frame.payload);
        if (!ack) return;
        const changed = await this.deploymentAcks.acknowledge(
          {
            id: conn.installationId,
            tenantId: conn.tenantId,
            serverId: conn.serverId,
          },
          frame.type === "deployment.deferred"
            ? "deferred"
            : frame.type === "deployment.staged"
            ? "staged"
            : frame.type === "deployment.applied"
              ? "applied"
              : "failed",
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
            tenantId: conn.tenantId, serverId: conn.serverId, deliveryId: ack.deliveryId,
            reasonCode: ack.reasonCode,
          } satisfies GatewayDeploymentFailedEvent);
        }
        return;
      }
      case "map.viewport.start": {
        if (!conn.helloReceived) return;
        const start = parseMapViewportStart(frame.payload);
        if (!start) return;
        await this.registry.startMapViewport(
          conn.serverId,
          conn.connectionId,
          start,
        );
        return;
      }
      case "map.viewport.tile": {
        if (!conn.helloReceived) return;
        const chunk = parseMapViewportTile(frame.payload);
        if (!chunk) return;
        await this.registry.putMapViewportTile(
          conn.serverId,
          conn.connectionId,
          chunk,
        );
        return;
      }
      case "map.viewport.complete": {
        if (!conn.helloReceived) return;
        const complete = parseMapViewportComplete(frame.payload);
        if (!complete) return;
        await this.registry.completeMapViewport(
          conn.serverId,
          conn.connectionId,
          complete,
        );
        return;
      }
      case "map.viewport.rejected": {
        if (!conn.helloReceived) return;
        const rejected = parseMapViewportRejected(frame.payload);
        if (!rejected) return;
        await this.registry.rejectMapViewport(
          conn.serverId,
          conn.connectionId,
          rejected,
        );
        return;
      }
      case "world.catalog": {
        if (!conn.helloReceived) return;
        const catalog = parseWorldCatalog(frame.payload);
        if (!catalog) return;
        await this.registry.setWorldCatalog(
          conn.serverId,
          conn.connectionId,
          catalog,
        );
        return;
      }
      case "region.catalog": {
        if (!conn.helloReceived) return;
        const catalog = parseRegionCatalog(frame.payload);
        if (!catalog) return;
        await this.registry.setRegionCatalog(conn.serverId, conn.connectionId, catalog);
        return;
      }
      case "region.catalog.unavailable": {
        if (!conn.helloReceived) return;
        const unavailable = parseRegionCatalogUnavailable(frame.payload);
        if (!unavailable) return;
        await this.registry.setRegionCatalogUnavailable(conn.serverId, conn.connectionId, unavailable);
        return;
      }
      case "region.catalog.not-modified": {
        if (!conn.helloReceived) return;
        const unchanged = parseRegionCatalogNotModified(frame.payload);
        if (!unchanged) return;
        await this.registry.settleRegionCatalogNotModified(conn.serverId, conn.connectionId, unchanged);
        return;
      }
      case "player.inventory": {
        // The reply to an on-demand `player.inventory.request` (ADR-0033/sprint 13). PRESENCE,
        // relayed into the volatile registry keyed by player uuid — never stored, exactly like
        // player.positions and map tiles (ADR-0030). The readout dispatched the request and polls
        // the registry for this snapshot; `requestId` correlates the panel, `uuid` keys the store.
        // Structurally checked, not trusted: a snapshot without its identity or its shape is dropped
        // rather than stored broken, matching the other live-payload gates above.
        if (!conn.helloReceived) return;
        const inv = parsePlayerInventory(frame.payload);
        if (!inv) {
          this.logger.warn(
            `Dropped malformed player.inventory from server ${conn.serverId}: ` +
              `${describePayloadParseError("player.inventory", frame.payload) ?? "invalid payload"}.`,
          );
          return;
        }
        await this.registry.setInventory(
          conn.serverId,
          conn.connectionId,
          inv.uuid,
          inv,
        );
        return;
      }
      case "placeholder.suggestions.page": {
        if (!conn.helloReceived) return;
        const page = parsePlaceholderSuggestionsPage(frame.payload);
        if (!page) return;
        await this.registry.setPlaceholderSuggestionsPage(
          conn.serverId,
          conn.connectionId,
          page,
        );
        return;
      }
      case "placeholder.suggestions.unavailable": {
        if (!conn.helloReceived) return;
        const unavailable = parsePlaceholderSuggestionsUnavailable(frame.payload);
        if (!unavailable) return;
        await this.registry.setPlaceholderSuggestionsUnavailable(
          conn.serverId,
          conn.connectionId,
          unavailable,
        );
        return;
      }
      // Diagnostics Module replies (ADR-0129): held in the volatile registry for the request on THIS
      // connection only, never persisted. A malformed or out-of-bounds reply is ignored, and the
      // request it would have answered reads `timeout` when its deadline passes.
      case "diagnostics.log.snapshot": {
        if (!conn.helloReceived) return;
        const snapshot = parseDiagnosticsLogSnapshot(frame.payload);
        if (!snapshot) return;
        await this.registry.setDiagnosticsLogSnapshot(conn.serverId, conn.connectionId, snapshot);
        return;
      }
      case "diagnostics.files.page": {
        if (!conn.helloReceived) return;
        const page = parseDiagnosticsFilesPage(frame.payload);
        if (!page) return;
        await this.registry.setDiagnosticsFilesPage(conn.serverId, conn.connectionId, page);
        return;
      }
      case "diagnostics.unavailable": {
        if (!conn.helloReceived) return;
        const unavailable = parseDiagnosticsUnavailable(frame.payload);
        if (!unavailable) return;
        await this.registry.setDiagnosticsUnavailable(conn.serverId, conn.connectionId, unavailable);
        return;
      }
      case "diagnostics.file.content": {
        if (!conn.helloReceived) return;
        const content = parseDiagnosticsFileContent(frame.payload);
        if (!content) return;
        await this.registry.setDiagnosticsFileContent(conn.serverId, conn.connectionId, content);
        return;
      }
      case "diagnostics.backups.list": {
        if (!conn.helloReceived) return;
        const list = parseDiagnosticsBackupsList(frame.payload);
        if (!list) return;
        await this.registry.setDiagnosticsBackupsList(conn.serverId, conn.connectionId, list);
        return;
      }
      case "diagnostics.change.preview": {
        if (!conn.helloReceived) return;
        const preview = parseDiagnosticsChangePreview(frame.payload);
        if (!preview) return;
        await this.registry.setDiagnosticsChangePreview(conn.serverId, conn.connectionId, preview);
        return;
      }
      case "diagnostics.change.result": {
        // Settles a Server File Change Intent (ADR-0130) the same way `player.moderate.result`
        // settles a moderation one: GATEWAY emits, INTENT flips the row inside this socket's tenant.
        if (!conn.helloReceived) return;
        const result = parseDiagnosticsChangeResult(frame.payload);
        if (!result) return;
        this.events.emit(GATEWAY_DIAGNOSTICS_CHANGE_RESULT, {
          tenantId: conn.tenantId,
          serverId: conn.serverId,
          result,
        } satisfies GatewayDiagnosticsChangeResultEvent);
        return;
      }
      case "player.moderate.result": {
        // The ONE inbound frame this feature acts on (ADR-0033): the outcome of a moderation
        // intent. This SETTLES the ledger
        // row — but GATEWAY may not import INTENT (a link exists whether or not a control plane
        // listens), so it EMITS the fact and `IntentSettleListener` flips the row. `conn.tenantId`
        // is the socket's authenticated tenant; it rides the event so the listener can open a
        // frame and scope the settle — a plugin cannot settle another tenant's intent.
        if (!conn.helloReceived) return;
        const result = parsePlayerModerateResult(frame.payload);
        if (!result) return;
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
        return;
      }
      case "map.render.result": {
        if (!conn.helloReceived) return;
        const result = parseMapRenderResult(frame.payload);
        if (!result) return;
        this.events.emit(GATEWAY_MODERATE_RESULT, {
          tenantId: conn.tenantId,
          serverId: conn.serverId,
          intentId: result.intentId,
          ok: result.ok,
          error: result.error,
        } satisfies GatewayModerateResultEvent);
        return;
      }
      case "story.variables.reset.result": {
        // Settles a Story State reset Intent (ADR-0132) through the same event as the map result;
        // the structured outcome is kept on the ledger row.
        if (!conn.helloReceived) return;
        const result = parseStoryVariablesResetResult(frame.payload);
        if (!result) return;
        this.events.emit(GATEWAY_MODERATE_RESULT, {
          tenantId: conn.tenantId,
          serverId: conn.serverId,
          intentId: result.intentId,
          ok: result.ok,
          error: result.error,
          outcome: result.outcome,
        } satisfies GatewayModerateResultEvent);
        return;
      }
      case "content.capabilities": {
        if (!conn.helloReceived) return;
        const parsed = parseContentCapabilityCatalog(frame.payload);
        if (!parsed.success) {
          this.logger.warn(
            `Server ${conn.serverId} sent an invalid content capability catalog; ignored: ${parsed.reason}`,
          );
          return;
        }
        await this.ctx.runAs(conn.tenantId, undefined, () =>
          this.servers.update(
            { id: conn.serverId },
            { contentCapabilities: parsed.data },
          ),
        );
        return;
      }
      case "npc.capabilities": {
        if (!conn.helloReceived) return;
        const parsed = parseNpcCapabilityCatalog(frame.payload);
        if (!parsed.success) {
          this.logger.warn(
            `Server ${conn.serverId} sent an invalid NPC capability catalog; ignored: ${parsed.reason}`,
          );
          return;
        }
        await this.ctx.runAs(conn.tenantId, undefined, () =>
          this.servers.update(
            { id: conn.serverId },
            { npcCapabilities: parsed.data },
          ),
        );
        return;
      }
      case "permission.provider.status": {
        if (!conn.helloReceived) return;
        const status = parsePermissionProviderStatus(frame.payload);
        if (!status) return;
        this.events.emit(GATEWAY_PERMISSION_PROVIDER_STATUS, {
          tenantId: conn.tenantId,
          serverId: conn.serverId,
          status,
        } satisfies GatewayPermissionProviderStatusEvent);
        return;
      }
      case "permission.snapshot.structural": {
        if (!conn.helloReceived) return;
        const value = parsePermissionSnapshotStructural(frame.payload);
        if (!value) return;
        this.events.emit(GATEWAY_PERMISSION_SNAPSHOT_STRUCTURAL, {
          tenantId: conn.tenantId, serverId: conn.serverId, ...value,
        } satisfies GatewayPermissionSnapshotStructuralEvent);
        return;
      }
      case "permission.snapshot.users": {
        if (!conn.helloReceived) return;
        const value = parsePermissionSnapshotUsers(frame.payload);
        if (!value) return;
        this.events.emit(GATEWAY_PERMISSION_SNAPSHOT_USERS, {
          tenantId: conn.tenantId, serverId: conn.serverId, ...value,
        } satisfies GatewayPermissionSnapshotUsersEvent);
        return;
      }
      case "permission.snapshot.failed": {
        if (!conn.helloReceived) return;
        const value = parsePermissionSnapshotFailed(frame.payload);
        if (!value) return;
        this.events.emit(GATEWAY_PERMISSION_SNAPSHOT_FAILED, {
          tenantId: conn.tenantId, serverId: conn.serverId, ...value,
        } satisfies GatewayPermissionSnapshotFailedEvent);
        return;
      }
      case "permission.catalog": {
        if (!conn.helloReceived) return;
        const value = parsePermissionCatalog(frame.payload);
        if (!value) return;
        this.events.emit(GATEWAY_PERMISSION_CATALOG, {
          tenantId: conn.tenantId, serverId: conn.serverId, ...value,
        } satisfies GatewayPermissionCatalogEvent);
        return;
      }
      case "permission.catalog.manifest": {
        if (!conn.helloReceived) return;
        const value = parsePermissionCatalogManifest(frame.payload);
        if (!value) return;
        this.events.emit(GATEWAY_PERMISSION_CATALOG_MANIFEST, {
          tenantId: conn.tenantId, serverId: conn.serverId, ...value,
        } satisfies GatewayPermissionCatalogManifestEvent);
        return;
      }
      case "permission.catalog.page": {
        if (!conn.helloReceived) return;
        const value = parsePermissionCatalogPage(frame.payload);
        if (!value) return;
        this.events.emit(GATEWAY_PERMISSION_CATALOG_PAGE, {
          tenantId: conn.tenantId, serverId: conn.serverId, ...value,
        } satisfies GatewayPermissionCatalogPageEvent);
        return;
      }
      default:
        // Engine→plugin types arriving FROM a plugin, or a type this build does not know.
        // Logged and ignored rather than fatal: a forward-compatible plugin may send
        // something new, and dropping the link over it would make every future rollout a
        // flag day.
        this.logger.debug(
          `Ignoring unexpected frame type "${frame.type}" from server ${conn.serverId}.`,
        );
    }
  }

  private async onHello(
    conn: LinkConnection,
    serverName: string,
    hello: LinkHello,
  ): Promise<void> {
    if (conn.helloReceived) {
      this.logger.warn(
        `Server ${conn.serverId} sent link.hello twice; closing.`,
      );
      this.closeSocket(
        conn,
        GatewayCloseCode.PROTOCOL_ERROR,
        "duplicate link.hello",
      );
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
      this.closeSocket(
        conn,
        GatewayCloseCode.REQUIRED_UPDATE,
        "update Theatron plugin and re-link from Studio",
      );
      return;
    }
    conn.localDevelopment = authorizeLocalDevelopmentSession({
      nodeEnv: process.env.NODE_ENV,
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
      runtimeCapabilities: [...conn.runtimeCapabilities].sort(),
    };

    // Registering DISPLACES any previous session for this server. The displaced socket is
    // told so with a terminal-for-that-socket code, otherwise a half-open connection from
    // a crashed network path lingers until its own deadline expires — during which
    // dispatch could route to it and reach nobody.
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
      // The hello's count seeds presence so a freshly linked server does not read "—
      // players" for a whole heartbeat interval. It is advisory (vision invariant 4) and
      // nothing authorizes on it.
      onlinePlayers: hello.onlinePlayers,
    });
    if (displaced && displaced.nodeId === NODE_ID) {
      const old = this.connections.get(displaced.connectionId);
      if (old) {
        this.closeSocket(
          old,
          GatewayCloseCode.SUPERSEDED,
          "a newer link took over",
        );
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

    // Listeners settle desired state the runtime reads right after link.ready (the pre-launch
    // first-party extension installation, ADR-0114). Bounded and fail-silent like the update
    // resolution below: a slow or failing listener must never stall or break the link. A local
    // development session selects its own extensions.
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

    // The additive update/dependency resolution (sprint 20, ADR-0039), computed from the just-
    // received hello values. Fail-SILENT by construction: any resolution error — OR a slow/stalled
    // catalog query — omits both fields and the link proceeds exactly as before. The timeout matters
    // because the socket has no deadline armed here (the hello timer is cleared above, the heartbeat
    // deadline is armed only after the send below), so a hung query must not be able to delay the
    // link.ready ack indefinitely; an update path must never break, or even stall, the link it rides on.
    //
    // `protocol: GATEWAY_PROTOCOL_VERSION` is correct because the handshake admits ONLY the current
    // protocol (a mismatch is refused before hello), so every live session speaks it. If the handshake
    // ever accepts a protocol range, resolve against the session's reported protocol instead.
    let update: PluginUpdateNotice = {};
    let modulePlanResolutionSucceeded = false;
    if (conn.localDevelopment) {
      // The checkout brings its own kernel and modules; only its provider pins travel, with the
      // lane's Bedrock Set when the server has Bedrock Support on (ADR-0147 §3).
      try {
        update = await withTimeout(
          (async () => this.pluginReleases.resolveLocalLinkPayload({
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
    } else try {
      update = await withTimeout(
        (async () => {
          const moduleRequirements =
            await this.modulePlanRequirements.forServer(
              conn.tenantId,
              conn.serverId,
            );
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

    // A conflicted or absent certified plan cannot execute the pending deployment. Settle that
    // intent explicitly: leaving the sealed row ready would make Studio poll `pending` forever.
    // Resolver infrastructure failures remain pending so a later reconnect can retry them.
    const pendingDeployment = modulePlanResolutionSucceeded
      ? await this.deploymentNoticeForLink(conn)
      : undefined;
    const runtimeDistributionReady =
      conn.localDevelopment || update.modulePlan?.state === "ready";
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
          runtimeSnapshotContentHash:
            pendingDeployment.runtimeSnapshotContentHash,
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

    // The deadline is armed only once the link is real, so the hello timeout and the
    // heartbeat deadline can never both be pending on one socket.
    conn.heartbeatTimer = setInterval(() => {
      void this.enforceHeartbeat(conn);
    }, HEARTBEAT_DEADLINE_MS);

    this.logger.log(
      `Server ${conn.serverId} ("${serverName}") linked — plugin ${hello.pluginVersion}, ` +
        `Minecraft ${hello.minecraftVersion} (${hello.serverBrand}), ` +
        `${hello.onlinePlayers} player(s) online.`,
    );

    // A fact about the socket, for whoever cares (see events/gateway.events.ts). Fires on
    // every connect/reconnect; the promo listener that reacts is idempotent by an atomic
    // conditional UPDATE, so re-firing is harmless. In-process and not awaited — the socket
    // path, and thus the plugin, never blocks on a listener.
    this.events.emit(GATEWAY_SERVER_LINKED, {
      tenantId: conn.tenantId,
      serverId: conn.serverId,
      installationId: conn.installationId,
    } satisfies GatewayServerLinkedEvent);
    this.announceBedrockStatus(conn, hello.moduleHealth);
  }

  /**
   * The parser dropped an invalid `moduleHealth.bedrock` and accepted the rest of the frame: a
   * module bug must never cut the link. Said once per socket, so a broken module cannot flood logs.
   */
  private warnInvalidBedrockStatus(conn: LinkConnection, payload: unknown): void {
    if (conn.bedrockStatusWarned) return;
    const reason = invalidBedrockStatus(payload);
    if (!reason) return;
    conn.bedrockStatusWarned = true;
    this.logger.warn(`Server ${conn.serverId} reported an invalid Bedrock status; ignored for this link: ${reason}`);
  }

  /** Bedrock Set evidence (ADR-0147 §5): emitted, never awaited, so the link never waits on it. */
  private announceBedrockStatus(conn: LinkConnection, moduleHealth: LinkHello["moduleHealth"]): void {
    if (!moduleHealth?.bedrock) return;
    this.events.emit(GATEWAY_BEDROCK_STATUS_REPORTED, {
      tenantId: conn.tenantId,
      serverId: conn.serverId,
      status: moduleHealth.bedrock,
    } satisfies GatewayBedrockStatusReportedEvent);
  }

  /** Player count and TPS update volatile presence on every heartbeat; Gateway keeps no telemetry history. */
  private async onHeartbeat(
    conn: LinkConnection,
    beat: LinkHeartbeat,
  ): Promise<void> {
    if (!conn.helloReceived) {
      this.logger.warn(
        `Server ${conn.serverId} heartbeat before link.hello; closing.`,
      );
      this.closeSocket(
        conn,
        GatewayCloseCode.PROTOCOL_ERROR,
        "heartbeat before hello",
      );
      return;
    }

    // Both volatile presence and durable authorization must observe accepted heartbeats.
    // A different engine replica has no access to this socket's in-memory presence.
    await this.registry.touch(conn.serverId, conn.connectionId, {
      onlinePlayers: beat?.onlinePlayers,
      tps: beat?.tps,
      moduleHealth: beat?.moduleHealth,
    });
    this.announceBedrockStatus(conn, beat?.moduleHealth);

    if (conn.sessionId) {
      await this.linkSessions.heartbeat(
        conn.sessionId,
        conn.tenantId,
      );
    }
    this.send(conn, "link.heartbeat.ack", { at: new Date().toISOString() });
  }

  /**
   * Cut a link that has gone quiet.
   *
   * The check is against the REGISTRY's `lastHeartbeatAt`, not a local timestamp, because
   * the registry is the thing that decides what an operator sees as online. A socket the
   * registry has already forgotten (superseded, or evicted) is closed here too.
   */
  private async enforceHeartbeat(conn: LinkConnection): Promise<void> {
    const session = await this.registry.get(conn.serverId);
    if (!session || session.connectionId !== conn.connectionId) {
      this.closeSocket(
        conn,
        GatewayCloseCode.SUPERSEDED,
        "no longer the active link",
      );
      return;
    }
    if (
      Date.now() - session.lastHeartbeatAt.getTime() >
      HEARTBEAT_DEADLINE_MS
    ) {
      this.logger.warn(
        `Server ${conn.serverId} missed the heartbeat deadline; closing the link.`,
      );
      this.closeSocket(
        conn,
        GatewayCloseCode.HEARTBEAT_TIMEOUT,
        "heartbeat timeout",
      );
    }
  }

  private async onClosed(
    conn: LinkConnection,
    code: number,
    reason: string | null,
  ): Promise<void> {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    if (conn.heartbeatTimer) clearInterval(conn.heartbeatTimer);
    this.connections.delete(conn.connectionId);

    // Compare-and-delete: this close may belong to a socket that has ALREADY been
    // superseded, in which case the registry entry belongs to its replacement and must
    // not be touched. Same for the durable row — a superseded session was already closed
    // by the reconnect that displaced it.
    const wasActive = await this.registry.unregister(
      conn.serverId,
      conn.connectionId,
    );
    if (!wasActive) {
      this.logger.debug(
        `Close of superseded connection ${conn.connectionId} for server ${conn.serverId}.`,
      );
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
    // Announce the disconnect so the control plane can settle any intent that was dispatched
    // down this link and never acked (sprint 13 DoD). Emitted only for the ACTIVE link — a
    // superseded socket returned above — so a reconnect does not fail its successor's intents.
    this.events.emit(GATEWAY_SERVER_DISCONNECTED, {
      tenantId: conn.tenantId,
      serverId: conn.serverId,
    } satisfies GatewayServerDisconnectedEvent);
    this.logger.log(`Server ${conn.serverId} unlinked (code ${code}).`);
  }

  // ---- dispatch ----------------------------------------------------------

  /**
   * Deliver a frame to a socket THIS replica owns. Called by the bus, never directly —
   * callers go through `DispatchBus.publish`, which is what makes the Redis adapter a
   * swap rather than a rewrite.
   */
  private deliverLocally(serverId: string, frame: GatewayFrame): boolean {
    for (const conn of this.connections.values()) {
      if (conn.serverId !== serverId || !conn.helloReceived) continue;
      if (conn.socket.readyState !== WebSocket.OPEN) continue;
      if (
        frame.type === "deployment.available" &&
        !this.supportsProtectedRuntime(conn)
      )
        continue;
      conn.socket.send(JSON.stringify(frame));
      return true;
    }
    return false;
  }

  private send(
    conn: LinkConnection,
    type: GatewayFrameType,
    payload: unknown,
  ): void {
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

  /**
   * Force-close a server's live link, if THIS node holds it (ADR-0035). Called when CORE
   * reports the server unreachable — deactivated by a plan downgrade or a manual suspend, or
   * removed — so the socket does not keep running until the plugin next disconnects. Closes
   * with `SERVER_INACTIVE`, the SAME terminal code the handshake refuses an inactive server
   * with, so the plugin (which already treats 4003 as terminal, `GATEWAY_TERMINAL_CLOSE_CODES`)
   * stops rather than reconnect-storming a suspended server.
   *
   * Single-replica for now: it can only close a connection this node holds. With a Redis-backed
   * registry (ADR-0018, unwritten) the live socket may sit on another replica; closing it there
   * rides the same seam and is a follow-up — `get()` returning a session this node does not hold
   * is a no-op here, not an error.
   */
  async closeServerLink(serverId: string): Promise<void> {
    const session = await this.registry.get(serverId);
    if (!session) return;
    const conn = this.connections.get(session.connectionId);
    if (!conn) return;
    this.logger.log(`Closing link for server ${serverId}: server deactivated.`);
    this.closeSocket(
      conn,
      GatewayCloseCode.SERVER_INACTIVE,
      "server deactivated",
    );
  }

  private closeSocket(
    conn: LinkConnection,
    code: number,
    reason: string,
  ): void {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    if (conn.heartbeatTimer) clearInterval(conn.heartbeatTimer);
    if (
      conn.socket.readyState === WebSocket.OPEN ||
      conn.socket.readyState === WebSocket.CONNECTING
    ) {
      // `close` sends a close FRAME carrying the code; `terminate` would not, and the
      // plugin would see 1006 and treat a deliberate refusal as a network blip.
      conn.socket.close(code, reason);
    }
  }
}

function modulePlanFailure(
  notice: PluginUpdateNotice,
  minecraftVersion: string,
): { code: string; message: string } {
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

// ---- helpers -------------------------------------------------------------

/** How long the link.ready update resolution may take before it is abandoned (the socket has no
 *  deadline armed during it, so a hung catalog query must not stall the ack). */
const RESOLVE_LINK_UPDATE_TIMEOUT_MS = 2_000;

/** How long link.ready waits for GATEWAY_SERVER_LINK_OPENING listeners before proceeding. */
const LINK_OPENING_TIMEOUT_MS = 2_000;

/** Reject with a timeout if `promise` has not settled within `ms`. The underlying query is not
 *  cancelled (it simply resolves into the void), but the caller stops waiting. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) =>
      setTimeout(
        () => reject(new Error(`timed out after ${ms}ms`)),
        ms,
      ).unref?.(),
    ),
  ]);
}

/**
 * Only as trustworthy as `trust proxy` makes it. Recorded for support and abuse triage
 * and NEVER used to authorize anything — the credential already did that.
 */
function remoteIpOf(req: IncomingMessage): string | null {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim().slice(0, 64);
  }
  return req.socket.remoteAddress?.slice(0, 64) ?? null;
}

