import type { EntityManager } from "typeorm";
import type { TenantMembership } from "engine/modules/tenancy/database/entities/tenant-membership.entity.ts";
import type { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

/**
 * Called with the active collaborator count (owners excluded), taken under the workspace's limits
 * lock, and the manager that holds the lock. Throws to refuse the seat.
 */
export type SeatGate = (collaborators: number, manager: EntityManager) => Promise<void>;

/** The membership reads and writes that code outside the module needs, on the tenant seam. */
export abstract class TenantMemberships {
  /** Every active membership of a user in an active workspace, across workspaces. Runs before a frame exists. */
  abstract findActiveForUserAcrossTenants(userId: string): Promise<TenantMembership[]>;

  /** The user's active membership in the current workspace, `null` when the workspace or the membership is inactive. */
  abstract findActiveInActiveTenant(userId: string): Promise<TenantMembership | null>;

  /** Active non-owner memberships of the current workspace, the seats a plan counts. */
  abstract countActiveCollaborators(): Promise<number>;

  /**
   * Adds a member to the current workspace under its limits lock. `account` is a user id, or a
   * function that creates the account inside the same transaction and returns its id.
   */
  abstract addMember(
    account: string | ((manager: EntityManager) => Promise<string>),
    role: TenantRole,
    gate: SeatGate,
  ): Promise<TenantMembership>;
}
