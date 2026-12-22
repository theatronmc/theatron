import { Injectable, Logger } from "@nestjs/common";
import type { LinkHello } from "@apeyron-engineering/shared-types";
import { TenantContextService } from "engine/modules/tenancy";
import { ServerReports } from "engine/modules/core";
import { ServerSessionRepository } from "engine/modules/gateway/database/repositories/server-session.repository.ts";
import { NODE_ID } from "engine/modules/gateway/gateway.constants.ts";

@Injectable()
export class LinkSessionService {
  private readonly logger = new Logger(LinkSessionService.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly servers: ServerReports,
    private readonly sessions: ServerSessionRepository,
  ) {}

  open(params: {
    serverId: string;
    tenantId: string;
    installationId: string;
    hello: LinkHello;
    remoteIp: string | null;
  }): Promise<string | null> {
    const { serverId, tenantId, installationId, hello, remoteIp } = params;
    return this.withLifecycleFrame(tenantId, `Failed to record link open for server ${serverId}`, "error", () =>
      this.sessions.openCurrent({ serverId, installationId, hello, remoteIp, nodeId: NODE_ID }),
    );
  }

  async close(params: {
    sessionId: string | null;
    serverId: string;
    tenantId: string;
    at: Date;
    closeCode: number | null;
    closeReason: string | null;
  }): Promise<void> {
    const { sessionId, serverId, tenantId, at, closeCode, closeReason } = params;
    await this.withLifecycleFrame(tenantId, `Failed to record link close for server ${serverId}`, "error", async () => {
      if (sessionId) {
        await this.sessions.closeOpen(sessionId, { at, closeCode, closeReason });
      }
      await this.servers.recordLastSeen(serverId, at);
    });
  }

  async heartbeat(sessionId: string, tenantId: string): Promise<void> {
    await this.withLifecycleFrame(tenantId, `Failed to persist heartbeat for session ${sessionId}`, "warn", () =>
      this.sessions.touchCurrent(sessionId),
    );
  }

  private async withLifecycleFrame<T>(
    tenantId: string,
    failure: string,
    level: "error" | "warn",
    work: () => Promise<T>,
  ): Promise<T | null> {
    try {
      return await this.ctx.runAs(tenantId, undefined, work);
    } catch (err) {
      this.logger[level](`${failure}: ${(err as Error).message}`);
      return null;
    }
  }
}
