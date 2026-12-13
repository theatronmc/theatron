import { IsNull } from "typeorm";
import { Injectable, Logger } from "@nestjs/common";
import type { LinkHello } from "@apeyron-engineering/shared-types";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { ServerSessionRepository } from "../database/repositories/server-session.repository.ts";
import { NODE_ID } from "../gateway.constants.ts";

/**
 * The durable half of the link: `server_sessions` rows and the presence columns on
 * `servers`. The live half is `SessionRegistry`.
 *
 * ## Every method opens its own tenant frame
 *
 * Not style — required. A WebSocket lifecycle callback has NO REQUEST behind it, so there
 * is no ambient frame at all and `TenantScopedRepository` throws by design (see
 * `TenantContextService`). The tenant comes from the credential the engine itself
 * verified during the handshake, so the frame is authorized by construction.
 *
 * ## Nothing here may throw into a socket callback
 *
 * These run from `ws` event handlers. An unhandled rejection there does not fail a
 * request — there is no request — it takes down the process under Node's default unhandled
 * rejection behaviour. Every method therefore catches and logs: session persistence failure returns null and the gateway closes that connection before
 * link.ready. This avoids both unhandled socket rejections and a falsely ready runtime.
 */
@Injectable()
export class LinkSessionService {
  private readonly logger = new Logger(LinkSessionService.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly servers: ServerRepository,
    private readonly sessions: ServerSessionRepository,
  ) {}

  /**
   * Open a session row and stamp `servers.last_seen_at`.
   *
   * Any session this server left open is closed first. A replica that was SIGKILLed never
   * ran its disconnect path, so its rows are still open; without this sweep a server that
   * has reconnected fifty times has fifty rows claiming to be live, and "is it connected"
   * asked of the database answers yes forever.
   */
  async open(params: {
    serverId: string;
    tenantId: string;
    installationId: string;
    hello: LinkHello;
    remoteIp: string | null;
  }): Promise<string | null> {
    const { serverId, tenantId, installationId, hello, remoteIp } = params;
    try {
      return await this.ctx.runAs(tenantId, undefined, async () => {
        return this.sessions.openCurrent({ serverId, installationId, hello, remoteIp, nodeId: NODE_ID });
      });
    } catch (err) {
      this.logger.error(
        `Failed to record link open for server ${serverId}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** Close the session row and re-stamp `last_seen_at` — "last seen" means last connected. */
  async close(params: {
    sessionId: string | null;
    serverId: string;
    tenantId: string;
    at: Date;
    closeCode: number | null;
    closeReason: string | null;
  }): Promise<void> {
    const { sessionId, serverId, tenantId, at, closeCode, closeReason } = params;
    try {
      await this.ctx.runAs(tenantId, undefined, async () => {
        if (sessionId) {
          await this.sessions.update(
            { id: sessionId, disconnectedAt: IsNull() },
            { disconnectedAt: at, closeCode, closeReason },
          );
        }
        await this.servers.update({ id: serverId }, { lastSeenAt: at });
      });
    } catch (err) {
      this.logger.error(
        `Failed to record link close for server ${serverId}: ${(err as Error).message}`,
      );
    }
  }

  /** Persist every accepted heartbeat: this timestamp grants current-session authorization. */
  async heartbeat(
    sessionId: string,
    tenantId: string,
  ): Promise<void> {
    try {
      await this.ctx.runAs(tenantId, undefined, () =>
        this.sessions.touchCurrent(sessionId),
      );
    } catch (err) {
      this.logger.warn(
        `Failed to persist heartbeat for session ${sessionId}: ${(err as Error).message}`,
      );
    }
  }
}
