import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { PermissionCatalogSync } from "../entities/permission-catalog-sync.entity.ts";
import { ServerPermissionStateRepository } from "./server-permission-state.repository.ts";

export interface PermissionCatalogProgress {
  complete: boolean;
  nextPageIndex: number;
}

@Injectable()
export class PermissionCatalogSyncRepository extends TenantScopedRepository<PermissionCatalogSync> {
  constructor(
    dataSource: DataSource,
    tenantCtx: TenantContextService,
    private readonly states: ServerPermissionStateRepository,
  ) {
    super(dataSource.getRepository(PermissionCatalogSync), tenantCtx);
  }

  async begin(input: {
    syncId: string;
    requestId: string;
    serverId: string;
    revision: string;
    totalItems: number;
  }): Promise<PermissionCatalogProgress> {
    const existing = await this.findOneBy({ serverId: input.serverId });
    if (existing?.syncId === input.syncId && existing.revision === input.revision) {
      return this.activateIfComplete(existing);
    }
    if (existing) await this.delete({ syncId: existing.syncId });
    try {
      const sync = await this.save({ ...input, nextPageIndex: 0, items: [] });
      return this.activateIfComplete(sync);
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
      const winner = await this.findOneBy({ serverId: input.serverId });
      if (winner?.syncId !== input.syncId || winner.revision !== input.revision) throw error;
      return this.activateIfComplete(winner);
    }
  }

  async appendPage(input: {
    syncId: string;
    revision: string;
    pageIndex: number;
    items: Array<Record<string, unknown>>;
  }): Promise<PermissionCatalogProgress> {
    const sync = await this.findOneBy({ syncId: input.syncId });
    if (!sync || sync.revision !== input.revision) throw new Error("permission-catalog-sync-not-found");
    if (input.pageIndex < sync.nextPageIndex) return this.activateIfComplete(sync);
    if (input.pageIndex !== sync.nextPageIndex) throw new Error("permission-catalog-page-out-of-order");
    if (input.items.length === 0) throw new Error("permission-catalog-empty-page");
    const items = [...sync.items, ...input.items];
    if (items.length > sync.totalItems) throw new Error("permission-catalog-item-overflow");
    const nextPageIndex = sync.nextPageIndex + 1;
    const affected = await this.update(
      { syncId: sync.syncId, revision: sync.revision, nextPageIndex: sync.nextPageIndex },
      { items, nextPageIndex } as never,
    );
    if (affected === 0) {
      const current = await this.findOneBy({ syncId: input.syncId });
      if (current && input.pageIndex < current.nextPageIndex) return this.activateIfComplete(current);
      throw new Error("permission-catalog-page-out-of-order");
    }
    return this.activateIfComplete({ ...sync, items, nextPageIndex });
  }

  private async activateIfComplete(sync: PermissionCatalogSync): Promise<PermissionCatalogProgress> {
    const complete = sync.items.length === sync.totalItems;
    if (complete) await this.states.observeCatalog(sync.serverId, sync.items, sync.revision);
    return { complete, nextPageIndex: sync.nextPageIndex };
  }
}
