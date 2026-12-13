export const RUNTIME_DEPLOYMENT_ACQUIRED = "deployment.acquired";
export const RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED =
  "deployment.delivery_requested";
export const RESOURCE_PACK_BUILD_REQUESTED = "resource-pack.build.requested";
export const RESOURCE_PACK_BUILD_RESOLVED = "resource-pack.build.resolved";

export interface RuntimeDeploymentAcquiredEvent {
  tenantId: string;
  serverId: string;
  acquiredDeploymentId: string;
  runtimeSnapshotContentHash: string;
}

export interface RuntimeDeploymentDeliveryRequestedEvent extends RuntimeDeploymentAcquiredEvent {
  deliveryId: string;
  status: "pending";
}

export interface ResourcePackBuildRequestedEvent {
  tenantId: string;
  buildId: string;
  attempt: number;
}

export interface ResourcePackBuildResolvedEvent {
  exactTarget: ResourcePackExactTarget;
  result: "created" | "build_reuse" | "artifact_reuse";
}
import type { ResourcePackExactTarget } from "@apeyron-engineering/shared-types";
