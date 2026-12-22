import { HEARTBEAT_DEADLINE_MS } from "engine/modules/gateway/gateway.constants.ts";
import { ServerInstallation } from "engine/modules/gateway/database/entities/server-installation.entity.ts";
import { Server } from "engine/modules/core";
import type { LinkHello } from "@apeyron-engineering/shared-types";
import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { DataSource, IsNull, type EntityManager } from "typeorm";
import { ServerSession } from "engine/modules/gateway/database/entities/server-session.entity.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import type { RuntimeSessionIdentity, ServerSessions } from "engine/modules/gateway/ports/server-sessions.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

const RECORD_ONLINE_DAY = `INSERT INTO "server_online_days" ("server_id", "day", "tenant_id")
  VALUES ($1, ($2::timestamptz AT TIME ZONE 'UTC')::date, $3) ON CONFLICT DO NOTHING`;

@Injectable()
export class ServerSessionRepository extends TenantScopedRepository<ServerSession> implements ServerSessions {
  private readonly logger = new Logger(ServerSessionRepository.name);

  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(ServerSession), tenantCtx);
  }

  async countLinkedServers(): Promise<number> {
    const row = await this.scopedQueryBuilder("session")
      .select("COUNT(DISTINCT session.serverId)", "count")
      .getRawOne<{ count: string }>();
    return Number(row?.count ?? 0);
  }

  async closeOpen(
    id: string,
    ending: { at: Date; closeCode: number | null; closeReason: string | null },
  ): Promise<void> {
    await this.update(
      { id, disconnectedAt: IsNull() },
      { disconnectedAt: ending.at, closeCode: ending.closeCode, closeReason: ending.closeReason },
    );
  }

  async openCurrent(input: {
    serverId: string;
    installationId: string;
    hello: LinkHello;
    remoteIp: string | null;
    nodeId: string;
  }) {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.unscoped().manager.transaction(async (manager) => {
      const server = await manager
        .getRepository(Server)
        .createQueryBuilder("server")
        .where("server.id = :id AND server.tenantId = :tenantId AND server.active = true", {
          id: input.serverId,
          tenantId,
        })
        .setLock("pessimistic_write")
        .getOne();
      if (!server) throw new NotFoundException("Server not found");
      const installation = await manager
        .getRepository(ServerInstallation)
        .createQueryBuilder("installation")
        .where(
          "installation.id = :id AND installation.tenantId = :tenantId AND installation.serverId = :serverId AND installation.status = 'active'",
          { id: input.installationId, tenantId, serverId: input.serverId },
        )
        .setLock("pessimistic_read")
        .getOne();
      if (!installation) throw new NotFoundException("Runtime installation is no longer active");
      const [clock] = await manager.query<{ at: Date }[]>("SELECT clock_timestamp() AS at");
      if (!clock) throw new Error("The database returned no clock reading");
      const { at } = clock;
      const repo = manager.getRepository(ServerSession);
      await repo.update(
        { tenantId, serverId: input.serverId, disconnectedAt: IsNull() },
        { disconnectedAt: at, closeCode: null, closeReason: "superseded by a new link" },
      );
      const session = await repo.save(
        repo.create({
          tenantId,
          serverId: input.serverId,
          installationId: input.installationId,
          connectedAt: at,
          lastHeartbeatAt: at,
          pluginVersion: input.hello.pluginVersion,
          pluginTarget: input.hello.pluginTarget ?? null,
          minecraftVersion: input.hello.minecraftVersion,
          runtimeCapabilities: [...new Set(input.hello.runtimeCapabilities ?? [])].sort(compareCodeUnits),
          serverBrand: input.hello.serverBrand,
          remoteIp: input.remoteIp,
          nodeId: input.nodeId,
        }),
      );
      await manager.getRepository(Server).update(
        { id: input.serverId, tenantId },
        {
          lastSeenAt: at,
          pluginVersion: input.hello.pluginVersion,
          pluginTarget: input.hello.pluginTarget ?? null,
          extensionRuntimeAbi: input.hello.extensionRuntimeAbi ?? null,
          minecraftVersion: input.hello.minecraftVersion,
          serverBrand: input.hello.serverBrand,
          ...(server.firstLinkedAt ? {} : { firstLinkedAt: at }),
        },
      );
      await manager.query(RECORD_ONLINE_DAY, [input.serverId, at, tenantId]);
      return session.id;
    });
  }

  async lockCurrentRuntime(manager: EntityManager, input: RuntimeSessionIdentity): Promise<ServerSession> {
    const tenantId = this.tenantCtx.requireTenantId();
    const server = await manager
      .getRepository(Server)
      .createQueryBuilder("server")
      .where("server.id = :id AND server.tenantId = :tenantId AND server.active = true", {
        id: input.serverId,
        tenantId,
      })
      .setLock("pessimistic_write")
      .getOne();
    if (!server) throw new NotFoundException("Current runtime session not found");
    const installation = await manager
      .getRepository(ServerInstallation)
      .createQueryBuilder("installation")
      .where(
        "installation.id = :id AND installation.serverId = :serverId AND installation.tenantId = :tenantId AND installation.status = 'active'",
        { id: input.installationId, serverId: input.serverId, tenantId },
      )
      .setLock("pessimistic_read")
      .getOne();
    if (!installation) throw new NotFoundException("Current runtime session not found");
    const session = await manager
      .getRepository(ServerSession)
      .createQueryBuilder("session")
      .where(
        "session.id = :sessionId AND session.serverId = :serverId AND session.installationId = :installationId AND session.tenantId = :tenantId",
        { ...input, tenantId },
      )
      .andWhere("session.disconnectedAt IS NULL")
      .andWhere("session.lastHeartbeatAt > clock_timestamp() - (:deadline * interval '1 millisecond')", {
        deadline: HEARTBEAT_DEADLINE_MS,
      })
      .setLock("pessimistic_read")
      .getOne();
    if (!session) throw new NotFoundException("Current runtime session not found");
    return session;
  }

  currentForServer(serverId: string): Promise<ServerSession | null> {
    this.tenantCtx.requireTenantId();
    return this.scopedQueryBuilder("session")
      .innerJoin(
        ServerInstallation,
        "installation",
        "installation.id = session.installationId AND installation.tenantId = session.tenantId AND installation.status = 'active'",
      )
      .innerJoin(
        Server,
        "server",
        "server.id = session.serverId AND server.tenantId = session.tenantId AND server.active = true",
      )
      .andWhere("session.serverId = :serverId", { serverId })
      .andWhere("session.disconnectedAt IS NULL")
      .andWhere("session.lastHeartbeatAt > clock_timestamp() - (:deadline * interval '1 millisecond')", {
        deadline: HEARTBEAT_DEADLINE_MS,
      })
      .getOne();
  }

  async touchCurrent(sessionId: string): Promise<void> {
    const tenantId = this.tenantCtx.requireTenantId();
    const [rows] = await this.unscoped().query<[Array<{ serverId: string; nowAt: Date; newDay: boolean }>, number]>(
      `UPDATE "server_sessions" s SET "last_heartbeat_at" = clock_timestamp()
       FROM "server_sessions" prev
       WHERE prev."id" = s."id" AND s."id" = $1 AND s."tenant_id" = $2 AND s."disconnected_at" IS NULL
       RETURNING s."server_id" AS "serverId", s."last_heartbeat_at" AS "nowAt",
         (prev."last_heartbeat_at" IS NULL
           OR (prev."last_heartbeat_at" AT TIME ZONE 'UTC')::date <> (s."last_heartbeat_at" AT TIME ZONE 'UTC')::date) AS "newDay"`,
      [sessionId, tenantId],
    );
    const beat = rows[0];
    if (!beat?.newDay) return;
    try {
      await this.unscoped().query(RECORD_ONLINE_DAY, [beat.serverId, beat.nowAt, tenantId]);
    } catch (error) {
      this.logger.warn(`Failed to record the online day for server ${beat.serverId}: ${(error as Error).message}`);
    }
  }

  async countOnlineDaysBetween(from: Date, to: Date): Promise<number> {
    const tenantId = this.tenantCtx.requireTenantId();
    const [row] = await this.unscoped().query<Array<{ days: number }>>(
      `SELECT COUNT(DISTINCT "day")::int AS "days" FROM "server_online_days"
       WHERE "tenant_id" = $1
         AND "day" >= ($2::timestamptz AT TIME ZONE 'UTC')::date
         AND "day" < ($3::timestamptz AT TIME ZONE 'UTC')::date`,
      [tenantId, from, to],
    );
    return row?.days ?? 0;
  }

  recentForServer(serverId: string, limit = 20): Promise<ServerSession[]> {
    return this.find({
      where: { serverId },
      order: { connectedAt: "DESC" },
      take: limit,
    });
  }
}
