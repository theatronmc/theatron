import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, In, IsNull, type DeepPartial, type EntityManager } from "typeorm";
import type { ContentCapabilityCatalog, NpcCapabilityCatalog } from "@apeyron-engineering/shared-types";
import { Server } from "engine/modules/core/database/entities/server.entity.ts";
import { Tool } from "engine/modules/core/database/entities/tool.entity.ts";
import { ServerTool } from "engine/modules/core/database/entities/server-tool.entity.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import type { SlotGate } from "engine/modules/core/ports/slot-gate.ts";
import type { BedrockRelayPorts } from "engine/modules/core/ports/bedrock-relay-ports.ts";
import type { ServerReports } from "engine/modules/core/ports/server-reports.ts";
import { xactLockTenantLimits } from "engine/shared/advisory-lock.ts";
import { isUniqueViolation } from "engine/shared/pg-errors.ts";

export interface CreationReceipt {
  requestId?: string;
  payloadHash: string;
}

@Injectable()
export class ServerRepository extends TenantScopedRepository<Server> implements ServerReports, BedrockRelayPorts {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Server), tenantCtx);
  }

  createGated(data: DeepPartial<Server>, gate: SlotGate, receipt?: CreationReceipt): Promise<Server> {
    return this.underLimitsLock(async (manager, tenantId) => {
      const servers = manager.getRepository(Server);
      if (receipt?.requestId) {
        const existing = await servers
          .createQueryBuilder("server")
          .withDeleted()
          .addSelect(["server.creationRequestId", "server.creationPayloadHash"])
          .where("server.tenantId = :tenantId AND server.creationRequestId = :requestId", {
            tenantId,
            requestId: receipt.requestId,
          })
          .getOne();
        if (existing) {
          if (existing.creationPayloadHash !== receipt.payloadHash) {
            throw new ConflictException("Creation request was already used with different server settings.");
          }
          if (existing.deletedAt) throw new ConflictException("The server for this creation request was deleted.");
          return existing;
        }
      }
      await gate(await servers.count({ where: { tenantId } }), manager);
      const server = await servers.save(
        servers.create({
          ...data,
          tenantId,
          creationRequestId: receipt?.requestId ?? null,
          creationPayloadHash: receipt?.requestId ? receipt.payloadHash : null,
        }),
      );
      const tools = await manager.getRepository(Tool).find();
      if (tools.length) {
        await manager
          .getRepository(ServerTool)
          .save(tools.map((tool) => ({ tenantId, serverId: server.id, toolId: tool.id })));
      }
      return server;
    });
  }

  activateGated(id: string, gate: SlotGate): Promise<{ activated: boolean }> {
    return this.underLimitsLock(async (manager, tenantId) => {
      const current = await manager.findOne(Server, { where: { id, tenantId } });
      if (!current) throw new NotFoundException("Server not found");
      if (current.active) return { activated: false };
      await gate(await manager.count(Server, { where: { tenantId, active: true } }), manager);
      await manager.update(Server, { id, tenantId }, { active: true });
      return { activated: true };
    });
  }

  private underLimitsLock<T>(work: (manager: EntityManager, tenantId: string) => Promise<T>): Promise<T> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.unscoped().manager.transaction(async (manager) => {
      await xactLockTenantLimits(manager, tenantId);
      return work(manager, tenantId);
    });
  }

  findAllForScope(): Promise<Server[]> {
    return this.find({ order: { name: "ASC" } });
  }

  findActiveAcrossTenants(): Promise<Server[]> {
    return this.unscoped().find({
      where: { active: true },
      order: { name: "ASC", id: "ASC" },
    });
  }

  page(options: { search?: string; limit: number; offset: number }): Promise<[Server[], number]> {
    const qb = this.scopedQueryBuilder("server");
    if (options.search) {
      qb.andWhere("server.name ILIKE :q", { q: `%${options.search}%` });
    }
    return qb
      .orderBy("server.name", "ASC")
      .addOrderBy("server.id", "ASC")
      .take(options.limit)
      .skip(options.offset)
      .getManyAndCount();
  }

  pageOrderedByPresence(options: {
    onlineIds: string[];
    search?: string;
    limit: number;
    offset: number;
  }): Promise<[Server[], number]> {
    const qb = this.scopedQueryBuilder("server");
    if (options.search) {
      qb.andWhere("server.name ILIKE :q", { q: `%${options.search}%` });
    }
    return qb
      .orderBy(
        "CASE WHEN server.id::text = ANY(:onlineIds) THEN 0 " +
          "WHEN server.last_seen_at IS NOT NULL THEN 1 ELSE 2 END",
        "ASC",
      )
      .addOrderBy("server.name", "ASC")
      .setParameter("onlineIds", options.onlineIds)
      .take(options.limit)
      .skip(options.offset)
      .getManyAndCount();
  }

  findById(id: string): Promise<Server | null> {
    return this.findOneBy({ id });
  }

  async findBedrockRelayPort(id: string): Promise<number | null> {
    const row = await this.findOne({ where: { id }, select: { id: true, bedrockRelayPort: true } });
    return row?.bedrockRelayPort ?? null;
  }

  async claimBedrockRelayPort(id: string, port: number): Promise<boolean> {
    try {
      return (await this.update({ id, bedrockRelayPort: IsNull() }, { bedrockRelayPort: port })) === 1;
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }

  findByLicenseKeyAcrossTenants(licenseKey: string): Promise<Server | null> {
    return this.unscoped().findOne({ where: { licenseKey } });
  }

  countForScope(): Promise<number> {
    return this.count({});
  }

  countActiveForScope(): Promise<number> {
    return this.count({ where: { active: true } });
  }

  findActiveOrderedByLastSeen(): Promise<Server[]> {
    return this.scopedQueryBuilder("server")
      .andWhere("server.active = true")
      .orderBy("server.last_seen_at", "DESC", "NULLS LAST")
      .addOrderBy("server.created_at", "ASC")
      .addOrderBy("server.id", "ASC")
      .getMany();
  }

  async recordLastSeen(id: string, at: Date): Promise<void> {
    await this.update({ id }, { lastSeenAt: at });
  }

  async recordContentCapabilities(id: string, catalog: ContentCapabilityCatalog): Promise<void> {
    await this.update({ id }, { contentCapabilities: catalog });
  }

  async recordNpcCapabilities(id: string, catalog: NpcCapabilityCatalog): Promise<void> {
    await this.update({ id }, { npcCapabilities: catalog });
  }

  applyPatch(id: string, patch: Parameters<ServerRepository["update"]>[1]): Promise<number> {
    return this.update({ id }, patch);
  }

  setActive(id: string, active: boolean): Promise<number> {
    return this.update({ id }, { active });
  }

  async softDeleteIfLive(id: string): Promise<Pick<Server, "id" | "tenantId"> | null> {
    const write = this.unscoped()
      .createQueryBuilder()
      .update()
      .set({ deletedAt: () => "now()" })
      .where("id = :id", { id })
      .andWhere("deleted_at IS NULL");
    const scope = this.tenantCtx.getTenantIdOrPlatform();
    if (scope !== null) write.andWhere("tenant_id = :tenantId", { tenantId: scope });
    const result = await write.returning(["id", "tenantId"]).execute();
    const [row] = result.raw as Array<{ id: string; tenant_id: string }>;
    return row ? { id: row.id, tenantId: row.tenant_id } : null;
  }

  deactivateByIds(ids: string[]): Promise<number> {
    if (ids.length === 0) return Promise.resolve(0);
    return this.update({ id: In(ids) }, { active: false });
  }
}
