import type { EntityManager } from "typeorm";
import type { TenantMembership } from "engine/modules/tenancy/database/entities/tenant-membership.entity.ts";
import type { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

export type SeatGate = (collaborators: number, manager: EntityManager) => Promise<void>;

export abstract class TenantMemberships {
  abstract findActiveForUserAcrossTenants(userId: string): Promise<TenantMembership[]>;

  abstract findActiveInActiveTenant(userId: string): Promise<TenantMembership | null>;

  abstract countActiveCollaborators(): Promise<number>;

  abstract addMember(
    account: string | ((manager: EntityManager) => Promise<string>),
    role: TenantRole,
    gate: SeatGate,
  ): Promise<TenantMembership>;
}
