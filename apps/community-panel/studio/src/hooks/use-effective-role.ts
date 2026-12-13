"use client";

import { useTenants } from "@/api/tenants";
import { useAuth } from "@/lib/auth";
import { useWorkspaceScope } from "@/lib/workspace-scope";
import { effectiveTenantRole, isPlatformOperator, isPlatformOwner, type EffectiveRole } from "@/lib/authorization";

/** Resolve the role for the active tenant. A pending lookup must not trigger the unauthorized redirect. */
export function useEffectiveRole(enabled = true): {
  role: EffectiveRole | null;
  isLoading: boolean;
} {
  const { user, status, activeTenant } = useAuth();
  const scope = useWorkspaceScope();
  const isPlatform = isPlatformOperator(user?.role);

  const tenants = useTenants(
    { limit: 100 },
    {
      enabled:
        enabled &&
        status === "authenticated" &&
        !!user &&
        !isPlatform &&
        !scope.isSupportMode,
    },
  );

  if (scope.isSupportMode && isPlatformOwner(user?.role)) {
    return { role: "TENANT_ADMIN", isLoading: false };
  }
  if (isPlatform) return { role: "PLATFORM", isLoading: false };
  if (status === "loading") return { role: null, isLoading: true };
  if (!enabled) return { role: null, isLoading: false };
  if (user && tenants.isPending) {
    return { role: null, isLoading: true };
  }

  const memberships = tenants.data?.items ?? [];
  const currentId = activeTenant ?? memberships[0]?.id ?? null;
  const current = memberships.find((t) => t.id === currentId);
  if (!current) return { role: null, isLoading: false };
  return { role: effectiveTenantRole(current.role), isLoading: false };
}
