import {
  featureDefault,
  featureSatisfies,
  Role,
  type FeatureKey,
  type FeatureValues,
} from "@apeyron-engineering/shared-types";

/** Mirrors the membership role in Engine DTOs. Platform authority is a separate Role. */
export enum TenantRole {
  OWNER = "OWNER",
  ADMIN = "ADMIN",
  MEMBER = "MEMBER",
}

export type EffectiveRole = "PLATFORM" | "TENANT_ADMIN" | "TENANT_MEMBER";
export type PlatformStaffRole = Role.OWNER | Role.ADMIN;

/** @public */
export const PLATFORM_STAFF_ROLES = [Role.ADMIN, Role.OWNER] as const;

const TENANT_ROLES = [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MEMBER] as const;

export function isPlatformOwner(role: string | null | undefined): role is Role.OWNER {
  return role === Role.OWNER;
}

export function isPlatformOperator(role: string | null | undefined): role is PlatformStaffRole {
  return isPlatformOwner(role) || role === Role.ADMIN;
}

export function isTenantOwner(role: string | null | undefined): boolean {
  return role === TenantRole.OWNER;
}

export function occupiesCollaboratorSeat(member: { role: TenantRole; active: boolean }): boolean {
  return member.active && !isTenantOwner(member.role);
}

export function effectiveTenantRole(role: string | null): EffectiveRole {
  return isTenantOwner(role) || role === TenantRole.ADMIN ? "TENANT_ADMIN" : "TENANT_MEMBER";
}

export function isWorkspaceTenantAdmin(role: string | null | undefined): boolean {
  return role === "TENANT_ADMIN";
}

export function hasWorkspaceMembership(role: EffectiveRole | null): boolean {
  return isWorkspaceTenantAdmin(role) || role === "TENANT_MEMBER";
}

export function canAdministerWorkspace(role: EffectiveRole | null): boolean {
  return role === "PLATFORM" || isWorkspaceTenantAdmin(role);
}

export function canPurchase(role: EffectiveRole | null, isSupportMode: boolean): boolean {
  return !isSupportMode && canAdministerWorkspace(role);
}

/** @public */
export function alternatePlatformStaffRole(role: PlatformStaffRole): PlatformStaffRole {
  return isPlatformOwner(role) ? Role.ADMIN : Role.OWNER;
}

/** @public */
export interface MemberActor {
  userId?: string;
  platformRole?: string;
  tenantRole?: string | null;
  /** A tenant selected by route parameter, on the platform administration surface. */
  scopedTenantId?: string;
}

/** @public */
export function actsAsPlatformForTenant(actor: MemberActor): boolean {
  return !!actor.scopedTenantId && isPlatformOperator(actor.platformRole);
}

/** @public */
export function assignableMemberRoles(actor: MemberActor): readonly TenantRole[] {
  return actsAsPlatformForTenant(actor) || isTenantOwner(actor.tenantRole) ? TENANT_ROLES : [TenantRole.MEMBER];
}

/** @public */
export function canManageMember(actor: MemberActor, target: { userId: string; role: TenantRole }): boolean {
  if (actsAsPlatformForTenant(actor)) return true;
  if (target.userId === actor.userId) return false;
  // The tenant member screen already requires tenant-admin access. Preserve its Member-only
  // fallback when a Support session has no membership row to supply the actor's role.
  return isTenantOwner(actor.tenantRole) || target.role === TenantRole.MEMBER;
}

/**
 * Missing entitlements stay permissive while a plan resolves. Engine writes still enforce them.
 *
 * @public
 */
export function canUseFeature<K extends FeatureKey>(
  features: FeatureValues | null | undefined,
  key: K,
  required?: FeatureValues[K],
): boolean {
  const actual = features?.[key];
  if (actual === undefined) return true;
  if (required !== undefined) return featureSatisfies(key, actual, required);
  if (typeof actual === "number") return featureSatisfies(key, actual, 1);
  if (typeof actual === "boolean") return featureSatisfies(key, actual, true);
  return featureSatisfies(key, actual, featureDefault(key));
}
