import type { EntityManager } from "typeorm";
import type { WorkspacePolicy, WorkspaceValues } from "@apeyron-engineering/shared-types";

/** Bound by the deployment. Policy reads inside a write use the caller's transaction. */
export const USAGE_POLICY = Symbol("USAGE_POLICY");

/** The two counted features a limit gate answers for. */
export type CountedFeature = "servers.max" | "collaborators.max";

export interface UsagePolicy {
  readonly source: WorkspacePolicy["source"];

  /** Platform operators bypass editing restrictions. Support Mode respects them. */
  gatedValues(manager?: EntityManager): Promise<WorkspaceValues | null>;

  /** Values frozen into a publication always belong to its workspace. */
  workspaceValues(manager?: EntityManager): Promise<WorkspaceValues>;

  /** Count under xactLockTenantLimits and pass its manager to avoid waiting on a second connection. */
  assertBelow(feature: CountedFeature, current: number, manager?: EntityManager): Promise<void>;
}

export const WORKSPACE_POLICY_CHANGED = "workspace.policy.changed";

export interface WorkspacePolicyChanged {
  tenantId: string;
  values: WorkspaceValues;
}
