import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { ServerPermissionState } from "engine/modules/permissions/database/entities/server-permission-state.entity.ts";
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

  /**
   * Turns Permissions on or off for the server, keeping what the provider last reported. Creates
   * the row when `current` is `null`.
   */
  saveEnabled(
    serverId: string,
    enabled: boolean,
    current: ServerPermissionState | null,
    unobservedReason: string,
  ): Promise<ServerPermissionState> {
    return this.save({
      ...(current ? { id: current.id } : {}),
      serverId,
      enabled,
      providerState: current?.providerState ?? "absent",
      providerVersion: current?.providerVersion ?? null,
      apiVersion: current?.apiVersion ?? null,
      requiredApiVersion: current?.requiredApiVersion ?? "5.5",
      reason: current?.reason ?? unobservedReason,
    });
  }

  /** The first draft of a server that has no state yet, enabled, at lock version 1. */
  createWithDraft(
    serverId: string,
    draft: PermissionDraft,
    sourceHash: string,
    unobservedReason: string,
  ): Promise<ServerPermissionState> {
    return this.save({
      serverId,
      enabled: true,
      providerState: "absent",
      requiredApiVersion: "5.5",
      reason: unobservedReason,
      draft,
      lockVersion: 1,
      sourceHash,
    });
  }

  /** Records whether the LuckPerms import was accepted or declined. */
  async recordImportDecision(serverId: string, decision: "accepted" | "declined"): Promise<void> {
    await this.update({ serverId }, { importDecision: decision });
  }

  /** Flags the server for repair and forgets its active deployment, after a failed compensation. */
  async markRepairRequired(serverId: string): Promise<void> {
    await this.update({ serverId }, { repairRequired: true, activeDeploymentId: null });
  }

  updateDraft(
    serverId: string,
    expectedLockVersion: number,
    draft: PermissionDraft,
    sourceHash: string,
  ): Promise<number> {
    return this.updateDraftAlong(serverId, expectedLockVersion, { draft, sourceHash });
  }

  /** Replaces the draft and records the role retirement that came with it. */
  updateDraftWithRetirement(
    serverId: string,
    expectedLockVersion: number,
    change: { draft: PermissionDraft; sourceHash: string; retirements: ServerPermissionState["retirements"] },
  ): Promise<number> {
    return this.updateDraftAlong(serverId, expectedLockVersion, change);
  }

  /** Replaces the draft and keeps the conflicts that are still open. */
  updateDraftWithConflicts(
    serverId: string,
    expectedLockVersion: number,
    change: { draft: PermissionDraft; sourceHash: string; conflicts: ServerPermissionState["conflicts"] },
  ): Promise<number> {
    return this.updateDraftAlong(serverId, expectedLockVersion, change);
  }

  private updateDraftAlong(
    serverId: string,
    expectedLockVersion: number,
    change: { draft: PermissionDraft; sourceHash: string } & Record<string, unknown>,
  ): Promise<number> {
    // TypeORM's deep partial type cannot represent arbitrary nested jsonb, although Postgres can.
    return this.update({ serverId, lockVersion: expectedLockVersion }, {
      ...change,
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
