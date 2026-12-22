"use client";

import type { ReactNode } from "react";
import { useEffectiveRole } from "@/hooks/use-effective-role";
import {
  canAdministerWorkspace,
  canPurchase,
  hasWorkspaceMembership,
  isPlatformOwner,
  isWorkspaceTenantAdmin,
} from "@/lib/authorization";
import { useAuth } from "@/lib/auth";
import { useWorkspaceScope } from "@/lib/workspace-scope";

interface AuthorizationOptions {
  resolveRole?: boolean;
}

export function useAuthorization({ resolveRole = true }: AuthorizationOptions = {}) {
  const { user } = useAuth();
  const scope = useWorkspaceScope();
  const { role, isLoading } = useEffectiveRole(resolveRole);

  return {
    role,
    isLoading,
    isPlatformOwner: isPlatformOwner(user?.role),
    isWorkspaceAdmin: canAdministerWorkspace(role),
    isWorkspaceTenantAdmin: isWorkspaceTenantAdmin(role),
    hasWorkspaceMembership: hasWorkspaceMembership(role),
    canPurchase: canPurchase(role, scope.isSupportMode),
    isSupportMode: scope.isSupportMode,
    scope,
  };
}

export function Authorization({
  policy,
  forbiddenFallback = null,
  children,
  resolveRole,
}: AuthorizationOptions & {
  policy: (authorization: ReturnType<typeof useAuthorization>) => boolean;
  forbiddenFallback?: ReactNode;
  children: ReactNode;
}) {
  const authorization = useAuthorization({ resolveRole });
  return policy(authorization) ? children : forbiddenFallback;
}
