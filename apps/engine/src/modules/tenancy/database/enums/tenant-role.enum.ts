export enum TenantRole {
  OWNER = "OWNER",
  ADMIN = "ADMIN",
  MEMBER = "MEMBER",
}

export const TENANT_ROLE_RANK: Record<TenantRole, number> = {
  [TenantRole.OWNER]: 30,
  [TenantRole.ADMIN]: 20,
  [TenantRole.MEMBER]: 10,
};

type HeldTenantRole = TenantRole | string | undefined;

export function tenantRoleAtLeast(held: HeldTenantRole, needed: TenantRole): boolean {
  const heldRank = TENANT_ROLE_RANK[held as TenantRole] ?? 0;
  return heldRank > 0 && heldRank >= TENANT_ROLE_RANK[needed];
}

export function tenantRoleOutranks(
  actor: TenantRole | string | undefined,
  target: TenantRole | string | undefined,
): boolean {
  const actorRank = TENANT_ROLE_RANK[actor as TenantRole] ?? 0;
  const targetRank = TENANT_ROLE_RANK[target as TenantRole] ?? 0;
  return actorRank > 0 && actorRank > targetRank;
}
