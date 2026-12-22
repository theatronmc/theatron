import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { type ControlIntentType, IntentPreflightRegistry } from "engine/modules/intent";
import { ServerPermissionStateRepository } from "engine/modules/permissions/database/repositories/server-permission-state.repository.ts";
import { PermissionReconciliationRepository } from "engine/modules/permissions/database/repositories/permission-reconciliation.repository.ts";
import { AcquiredDeployments } from "engine/modules/authoring";
import { permissionDraftFromDeployment } from "engine/modules/permissions/domain/active-permission-draft.ts";

const TYPES = [
  "player.permission.assign",
  "player.permission.remove",
  "player.permission.promote",
  "player.permission.demote",
] as const satisfies readonly ControlIntentType[];

function bindingTarget(params: Record<string, unknown>): string | null {
  if (typeof params.roleId === "string") return params.roleId;
  return typeof params.trackId === "string" ? params.trackId : null;
}

@Injectable()
export class PermissionIntentPreflightRegistrar implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: IntentPreflightRegistry,
    private readonly states: ServerPermissionStateRepository,
    private readonly reconciliation: PermissionReconciliationRepository,
    private readonly deployments: AcquiredDeployments,
  ) {}
  onModuleInit(): void {
    this.unregister = this.registry.register(TYPES, (input) => this.check(input));
  }
  onModuleDestroy(): void {
    this.unregister?.();
  }

  private async check(input: { serverId: string; params: Record<string, unknown> }): Promise<string | null> {
    const state = await this.states.findByServer(input.serverId);
    if (!state?.enabled) return "permission-module-disabled";
    if (!state?.activeDeploymentId) return "permission-baseline-required";
    if (!["provisioned_compatible", "operator_compatible"].includes(state.providerState))
      return "permission-provider-unavailable";
    if (state.repairRequired) return "permission-repair-required";
    if (await this.reconciliation.findActive(input.serverId)) return "permission-operation-active";
    const target = bindingTarget(input.params);
    if (!target) return "missing-binding";
    const activeDraft = permissionDraftFromDeployment(await this.deployments.findById(state.activeDeploymentId));
    if (!activeDraft) return "missing-binding";
    const exists = input.params.roleId
      ? activeDraft.roles.some((role) => role.id === target)
      : activeDraft.tracks.some((track) => track.id === target);
    if (!exists) return "missing-binding";
    const conflictedIds = new Set(state.conflicts.map((conflict) => String(conflict.id)));
    if (conflictedIds.has(target)) return "permission-conflict";
    if (input.params.trackId) {
      const track = activeDraft.tracks.find((candidate) => candidate.id === target);
      if (!track) return "missing-binding";
      if (track.roleIds.some((roleId) => conflictedIds.has(roleId))) return "permission-conflict";
    }
    return null;
  }
}
