import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type { PermissionDraft } from "@apeyron-engineering/shared-types";
import { ServerRuntimeContributorRegistry } from "engine/modules/authoring";
import { ServerPermissionStateRepository } from "engine/modules/permissions/database/repositories/server-permission-state.repository.ts";
import { PermissionReconciliationRepository } from "engine/modules/permissions/database/repositories/permission-reconciliation.repository.ts";

@Injectable()
export class PermissionRuntimeContributor implements OnModuleInit, OnModuleDestroy {
  private static readonly MAX_RETIREMENT_PLAYERS = 1_000;
  private unregister?: () => void;

  constructor(
    private readonly registry: ServerRuntimeContributorRegistry,
    private readonly states: ServerPermissionStateRepository,
    private readonly reconciliation: PermissionReconciliationRepository,
  ) {}

  onModuleInit(): void {
    this.unregister = this.registry.register({
      id: "permissions",
      capture: (serverId, manager) => this.capture(serverId, manager),
    });
  }

  onModuleDestroy(): void {
    this.unregister?.();
  }

  private async capture(serverId: string, manager?: EntityManager) {
    if (manager) await this.reconciliation.lockStructural(manager, serverId);
    const state = manager
      ? await this.states.findByServerIn(manager, serverId)
      : await this.states.findByServer(serverId);
    if (!state?.enabled || state.draft.roles.length === 0) return null;
    const diagnostics = validatePublishable(
      state.draft,
      state.providerFingerprint,
      state.providerState,
      state.repairRequired,
    );
    const activeOperation = manager
      ? await this.reconciliation.findActiveIn(manager, serverId)
      : await this.reconciliation.findActive(serverId);
    if (activeOperation)
      diagnostics.push({
        code: "permissions.operation-active",
        path: "permissions",
        message: "Wait for the permissions operation in progress to finish.",
        details: { operationId: activeOperation.id },
      });
    const retirements = await Promise.all(
      state.retirements.map(async (retirement) => {
        const playerUuids = await this.reconciliation.playerUuidsWithProviderRole(
          serverId,
          retirement.providerKey,
          PermissionRuntimeContributor.MAX_RETIREMENT_PLAYERS + 1,
          manager,
        );
        if (playerUuids.length > PermissionRuntimeContributor.MAX_RETIREMENT_PLAYERS)
          diagnostics.push({
            code: "permissions.retirement-too-large",
            path: `permissions.roles.${retirement.roleId}`,
            message:
              "The retirement exceeds the safe limit of 1,000 players. Refresh and split the migration before publishing.",
            details: { roleId: retirement.roleId, limit: PermissionRuntimeContributor.MAX_RETIREMENT_PLAYERS },
          });
        return {
          ...structuredClone(retirement),
          playerUuids: playerUuids.slice(0, PermissionRuntimeContributor.MAX_RETIREMENT_PLAYERS),
        };
      }),
    );
    const body = {
      ...structuredClone(state.draft),
      expectedProviderFingerprint: state.providerFingerprint ?? "",
      ...(state.baseline ? { managedBaseline: structuredClone(state.baseline) } : {}),
      ...(retirements.length > 0 ? { retirements } : {}),
    };
    return {
      source: { module: "permissions", sourceHash: state.sourceHash, body },
      resources: [
        {
          key: "server:permissions",
          kind: "server-permissions",
          schemaVersion: 1,
          body,
          requiredCapabilities: ["permissions"],
          labels: { it: "Server permissions" },
        },
      ],
      diagnostics,
    };
  }
}

function validatePublishable(
  draft: PermissionDraft,
  fingerprint: string | null,
  providerState: string,
  repairRequired: boolean,
) {
  const diagnostics: Array<{ code: string; path: string; message: string; details: Record<string, unknown> }> = [];
  if (!draft.defaultRoleId)
    diagnostics.push({
      code: "permissions.default-role-required",
      path: "permissions.defaultRoleId",
      message: "Select a default role before publishing permissions.",
      details: {},
    });
  if (!fingerprint)
    diagnostics.push({
      code: "permissions.provider-unobserved",
      path: "permissions.provider",
      message: "Refresh the provider status before publishing permissions.",
      details: { action: "refresh" },
    });
  if (!["provisioned_compatible", "operator_compatible"].includes(providerState))
    diagnostics.push({
      code: "permissions.provider-unavailable",
      path: "permissions.provider",
      message: "A compatible LuckPerms must be available before publishing.",
      details: { providerState },
    });
  if (repairRequired)
    diagnostics.push({
      code: "permissions.repair-required",
      path: "permissions",
      message: "Permissions need a repair before you can publish.",
      details: { action: "refresh" },
    });
  return diagnostics;
}
