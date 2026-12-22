import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { ServerPermissionState } from "../entities/server-permission-state.entity.ts";
import type { PermissionDraft } from "@apeyron-engineering/shared-types";
import type { PermissionProviderStatusReport } from "@apeyron-engineering/shared-types";

@Injectable()
export class ServerPermissionStateRepository extends TenantScopedRepository<ServerPermissionState> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(ServerPermissionState), tenantCtx);
  }

  findByServer(serverId: string): Promise<ServerPermissionState | null> {
    return this.findOneBy({ serverId });
  }

  findByServerIn(manager: EntityManager, serverId: string): Promise<ServerPermissionState | null> {
    const tenantId = this.tenantCtx.getTenantIdOrPlatform();
    return manager.getRepository(ServerPermissionState).findOneBy({
      serverId,
      ...(tenantId ? { tenantId } : {}),
    });
  }

  updateDraft(
    serverId: string,
    expectedLockVersion: number,
    draft: PermissionDraft,
    sourceHash: string,
  ): Promise<number> {
    // TypeORM's deep partial type cannot represent arbitrary nested jsonb, although Postgres can.
    return this.update({ serverId, lockVersion: expectedLockVersion }, {
      draft,
      sourceHash,
      lockVersion: expectedLockVersion + 1,
    } as never);
  }

  async observeProvider(serverId: string, status: PermissionProviderStatusReport): Promise<void> {
    const affected = await this.update(
      { serverId },
      {
        providerState: status.state,
        providerVersion: status.providerVersion,
        apiVersion: status.apiVersion,
        requiredApiVersion: status.requiredApiVersion,
        reason: status.reason,
        observedProviderFingerprint: status.fingerprint ?? null,
        observedProviderDeploymentId: status.activeDeploymentId ?? null,
      },
    );
    if (affected > 0) return;
    try {
      await this.save({
        serverId,
        enabled: false,
        providerState: status.state,
        providerVersion: status.providerVersion,
        apiVersion: status.apiVersion,
        requiredApiVersion: status.requiredApiVersion,
        reason: status.reason,
        observedProviderFingerprint: status.fingerprint ?? null,
        observedProviderDeploymentId: status.activeDeploymentId ?? null,
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
      await this.observeProvider(serverId, status);
    }
  }

  async observeCatalog(
    serverId: string,
    catalog: Array<Record<string, unknown>>,
    catalogRevision: string | null = null,
  ): Promise<void> {
    const affected = await this.update({ serverId }, { catalog, catalogRevision } as never);
    if (affected > 0) return;
    try {
      await this.save({
        serverId,
        enabled: false,
        providerState: "absent",
        requiredApiVersion: "5.5",
        reason: "The server has not reported a permission provider yet.",
        catalog,
        catalogRevision,
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
      await this.update({ serverId }, { catalog, catalogRevision } as never);
    }
  }

  async establishBaseline(serverId: string, deploymentId: string, deployedDraft: PermissionDraft): Promise<void> {
    const current = await this.findByServer(serverId);
    if (!current?.enabled) return;
    await this.update({ serverId }, {
      baseline: deployedDraft,
      activeDeploymentId: deploymentId,
      providerFingerprint: current.observedProviderFingerprint ?? current.providerFingerprint,
      repairRequired: false,
      retirements: [],
    } as never);
  }

  async clearActiveDeployment(serverId: string): Promise<void> {
    await this.update({ serverId }, { activeDeploymentId: null });
  }
}
