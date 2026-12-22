import { Injectable } from "@nestjs/common";
import { AcquiredDeploymentRepository } from "../../AUTHORING_MODULE/database/repositories/acquired-deployment.repository.ts";
import { ServerPermissionStateRepository } from "../database/repositories/server-permission-state.repository.ts";
import { PermissionReconciliationRepository } from "../database/repositories/permission-reconciliation.repository.ts";
import { permissionDraftFromDeployment } from "../domain/active-permission-draft.ts";

@Injectable()
export class PermissionDeploymentFinalizer {
  constructor(
    private readonly deployments: AcquiredDeploymentRepository,
    private readonly states: ServerPermissionStateRepository,
    private readonly reconciliation: PermissionReconciliationRepository,
  ) {}

  async finalize(serverId: string, deploymentId: string): Promise<boolean> {
    const deployment = await this.deployments.findById(deploymentId);
    if (
      !deployment ||
      deployment.serverId !== serverId ||
      !deployment.deliveries.some((delivery) => delivery.status === "applied")
    )
      return false;
    if (!deployment.runtimeSnapshot.manifest.requiredCapabilities.includes("permissions")) {
      await this.states.clearActiveDeployment(serverId);
      return true;
    }
    const state = await this.states.findByServer(serverId);
    if (state?.observedProviderDeploymentId !== deploymentId || !state.observedProviderFingerprint) return false;
    const deployedDraft = permissionDraftFromDeployment(deployment);
    if (!deployedDraft) return false;
    await this.states.establishBaseline(serverId, deploymentId, deployedDraft);
    const finalized = await this.states.findByServer(serverId);
    await this.reconciliation.establishManagedBindings(serverId, deployedDraft, finalized?.providerFingerprint ?? null);
    return true;
  }
}
