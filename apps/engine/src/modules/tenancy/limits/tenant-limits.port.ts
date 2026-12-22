import type { EntityManager } from "typeorm";
import type { WorkspacePolicy, WorkspaceValues } from "@apeyron-engineering/shared-types";

export const USAGE_POLICY = Symbol("USAGE_POLICY");

export type CountedFeature = "servers.max" | "collaborators.max";

export interface UsagePolicy {
  readonly source: WorkspacePolicy["source"];

  gatedValues(manager?: EntityManager): Promise<WorkspaceValues | null>;

  workspaceValues(manager?: EntityManager): Promise<WorkspaceValues>;

  assertBelow(feature: CountedFeature, current: number, manager?: EntityManager): Promise<void>;
}

export const WORKSPACE_POLICY_CHANGED = "workspace.policy.changed";

export interface WorkspacePolicyChanged {
  tenantId: string;
  values: WorkspaceValues;
}
