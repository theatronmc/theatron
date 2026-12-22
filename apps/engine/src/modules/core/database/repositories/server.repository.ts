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

/**
 * The idempotency receipt a creation may carry (the launcher retries a partial installation):
 * a request id seen before answers the server it made, provided the settings are the same.
 */
export interface CreationReceipt {
  requestId?: string;
  payloadHash: string;
}

@Injectable()
export class ServerRepository extends TenantScopedRepository<Server> implements ServerReports, BedrockRelayPorts {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Server), tenantCtx);
  }

  /**
   * Creates a server for the current tenant with the row count taken UNDER the tenant's limits
   * lock (ADR-0116 §5), so two parallel creates cannot both pass `gate` with the same count. The
   * count is the same `countForScope` measures: non-soft-deleted rows. A replayed receipt answers
   * the existing row before the gate runs (it holds its slot already); the whole current tool
   * catalog is granted in the same transaction, so a replay never returns a server whose initial
   * grants failed after its slot was committed.
   */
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

  /**
   * Flips an inactive server active, with the ACTIVE count taken under the same lock. A miss
   * is a 404 like every other scoped read; an already-active row is left alone and reported
   * as such, so the caller can skip the gate for a no-op.
   */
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
    // Both create routes carry a tenant in the frame (a member's own, or the operator's
    // `runAsPlatformFor`), so a platform-wide frame here is a wiring bug, not a case.
    const tenantId = this.tenantCtx.requireTenantId();
    return this.unscoped().manager.transaction(async (manager) => {
      await xactLockTenantLimits(manager, tenantId);
      return work(manager, tenantId);
    });
  }

  findAllForScope(): Promise<Server[]> {
    return this.find({ order: { name: "ASC" } });
  }

  /** Cross-tenant maintenance list for platform-only cutover jobs. */
  findActiveAcrossTenants(): Promise<Server[]> {
    return this.unscoped().find({
      where: { active: true },
      order: { name: "ASC", id: "ASC" },
    });
  }

  /** Paged + searchable listing, filtered in Postgres rather than in the service. */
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

  /**
   * Same page as {@link page}, but grouped by live-connection state: online first, then
   * offline, then never-connected, and alphabetical within each group.
   *
   * `online` is not a column — it lives in the GATEWAY session registry — so the caller
   * (which owns presence) hands in the set of currently-connected server ids as plain
   * data. That keeps CORE ignorant of GATEWAY: no import, no cycle, and the ordering is
   * still a single Postgres query, so pagination stays correct across pages rather than
   * shuffling rows within a page. `offline` vs `never-connected` is `last_seen_at`, which
   * IS a column, so the other two buckets need nothing from the caller.
   */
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
        // `id::text = ANY(:onlineIds)` compares the uuid against a text[] param, which
        // avoids an empty-array type ambiguity and needs no `IN (:...spread)` expansion in
        // an ORDER BY clause. An empty set makes the first arm false for every row, so the
        // ordering degrades cleanly to offline-before-never.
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

  /** The server's Bedrock Relay Port, `null` before one is allocated (ADR-0150 §10). */
  async findBedrockRelayPort(id: string): Promise<number | null> {
    const row = await this.findOne({ where: { id }, select: { id: true, bedrockRelayPort: true } });
    return row?.bedrockRelayPort ?? null;
  }

  /**
   * Gives `port` to a server that has none yet. False when another live server holds it (the unique
   * index) or this server got one meanwhile; the caller re-reads and decides.
   */
  async claimBedrockRelayPort(id: string, port: number): Promise<boolean> {
    try {
      return (await this.update({ id, bedrockRelayPort: IsNull() }, { bedrockRelayPort: port })) === 1;
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }

  /**
   * License-key lookup for the plugin's registration call, which happens BEFORE any
   * tenant frame exists — the whole point of the call is to learn which tenant the server
   * belongs to. Hence `unscoped()`, and hence the name.
   *
   * The caller must open a frame with the returned `tenantId` before touching anything
   * else, and must treat a miss and an inactive server identically to the outside world
   * (an unknown key and a suspended one should not be distinguishable).
   */
  findByLicenseKeyAcrossTenants(licenseKey: string): Promise<Server | null> {
    return this.unscoped().findOne({ where: { licenseKey } });
  }

  countForScope(): Promise<number> {
    return this.count({});
  }

  /** Active (non-suspended, non-soft-deleted) servers of the current tenant. */
  countActiveForScope(): Promise<number> {
    return this.count({ where: { active: true } });
  }

  /**
   * Active servers of the current tenant, MOST-RECENTLY-ONLINE first (`last_seen_at` DESC,
   * nulls — never-linked — last), then oldest-created, then by id. Backs the plan-downgrade
   * reconcile (ADR-0116 §5): keep the top N active, deactivate the rest, so the server the
   * tenant is actually using stays up. The `created_at`/`id` tiebreakers make the kept set
   * DETERMINISTIC when `last_seen_at` ties (e.g. several never-linked servers).
   */
  findActiveOrderedByLastSeen(): Promise<Server[]> {
    return this.scopedQueryBuilder("server")
      .andWhere("server.active = true")
      .orderBy("server.last_seen_at", "DESC", "NULLS LAST")
      .addOrderBy("server.created_at", "ASC")
      .addOrderBy("server.id", "ASC")
      .getMany();
  }

  /** Stamps the moment the server's link last closed. */
  async recordLastSeen(id: string, at: Date): Promise<void> {
    await this.update({ id }, { lastSeenAt: at });
  }

  /** Stores the content capability catalog the server's plugin reported. */
  async recordContentCapabilities(id: string, catalog: ContentCapabilityCatalog): Promise<void> {
    await this.update({ id }, { contentCapabilities: catalog });
  }

  /** Stores the NPC capability catalog the server's plugin reported. */
  async recordNpcCapabilities(id: string, catalog: NpcCapabilityCatalog): Promise<void> {
    await this.update({ id }, { npcCapabilities: catalog });
  }

  /** Applies `patch` to the server's columns. The number of rows changed, 0 for a miss. */
  applyPatch(id: string, patch: Parameters<ServerRepository["update"]>[1]): Promise<number> {
    return this.update({ id }, patch);
  }

  /** Suspends or resumes the server. The number of rows changed, 0 for a miss. */
  setActive(id: string, active: boolean): Promise<number> {
    return this.update({ id }, { active });
  }

  /** Stamps `deleted_at`: the row and its children stay, hidden from every scoped read. */
  async softDeleteById(id: string): Promise<void> {
    await this.softDelete({ id });
  }

  /** Deactivate the given servers of the current tenant in one statement (downgrade reconcile). */
  deactivateByIds(ids: string[]): Promise<number> {
    if (ids.length === 0) return Promise.resolve(0);
    return this.update({ id: In(ids) }, { active: false });
  }
}
