/** Base role model. Extend with your own roles — and give each one a rank below. */
export enum Role {
  OWNER = "OWNER",
  ADMIN = "ADMIN",
  MEMBER = "MEMBER",
}

/**
 * The hierarchy OWNER > ADMIN > MEMBER, as a comparable rank. RolesGuard reads this:
 * `@Roles(Role.ADMIN)` means "ADMIN or better", so an OWNER is not locked out of an
 * admin route. Higher number = more privilege; an unranked role is refused.
 */
export const ROLE_RANK: Record<Role, number> = {
  [Role.OWNER]: 30,
  [Role.ADMIN]: 20,
  [Role.MEMBER]: 10,
};
