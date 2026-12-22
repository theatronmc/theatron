import type { PermissionRole } from "@apeyron-engineering/shared-types";

export type PermissionWorkspaceSection = "roles" | "tracks" | "presets" | "reconciliation";

export interface PendingPermissionRetirement {
  role: PermissionRole;
  players: number;
  childRoles: number;
  tracks: number;
}
