/**
 * The role a user holds INSIDE one tenant. Deliberately distinct from the Identity
 * `Role` enum, which is a PLATFORM-level role (the seeded operator account).
 *
 * Before memberships existed, "owner" was a single global role: being the owner of your
 * own tenant made you an owner of the whole deployment, which is how `GET /tenants` came
 * to hand every customer the full tenant directory. The split is the fix — per-tenant
 * authority lives here, in a row that names the tenant it applies to.
 */
export enum TenantRole {
  OWNER = "OWNER",
  ADMIN = "ADMIN",
  MEMBER = "MEMBER",
}

/** Comparable rank, mirroring Identity's ROLE_RANK: higher number = more privilege. */
export const TENANT_ROLE_RANK: Record<TenantRole, number> = {
  [TenantRole.OWNER]: 30,
  [TenantRole.ADMIN]: 20,
  [TenantRole.MEMBER]: 10,
};

type HeldTenantRole = TenantRole | string | undefined;

/** "held is `needed` or better". An unranked role ranks 0 and never satisfies anything. */
export function tenantRoleAtLeast(held: HeldTenantRole, needed: TenantRole): boolean {
  const heldRank = TENANT_ROLE_RANK[held as TenantRole] ?? 0;
  return heldRank > 0 && heldRank >= TENANT_ROLE_RANK[needed];
}

/**
 * "actor STRICTLY outranks target" — the primitive for member administration: an actor may
 * only act on, or hand out, a role beneath their own. An ADMIN outranks a MEMBER but not
 * another ADMIN (equal ⇒ false) and not an OWNER. An unranked role ranks 0, so it outranks
 * nobody and is outranked by every real role.
 */
export function tenantRoleOutranks(
  actor: TenantRole | string | undefined,
  target: TenantRole | string | undefined,
): boolean {
  const actorRank = TENANT_ROLE_RANK[actor as TenantRole] ?? 0;
  const targetRank = TENANT_ROLE_RANK[target as TenantRole] ?? 0;
  return actorRank > 0 && actorRank > targetRank;
}
