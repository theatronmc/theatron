"use client";

import type { PermissionRole } from "@apeyron-engineering/shared-types";
import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  usePermissionRetirementImpact,
  useRetirePermissionRole,
} from "@/features/permissions/api/permission-retirement";
import type { PendingPermissionRetirement } from "@/features/permissions/types/permission-workspace";

export function usePermissionRetirement(
  serverId: string,
  lockVersion: number | undefined,
  onRetired: (roleId: string) => void,
) {
  const t = useTranslations("ServerPermissionsPage");
  const retire = useRetirePermissionRole();
  const retirementImpact = usePermissionRetirementImpact();
  const [pendingRetirement, setPendingRetirement] = useState<PendingPermissionRetirement | null>(null);

  async function prepareRetirement(role: PermissionRole) {
    try {
      const impact = await retirementImpact.mutateAsync({
        serverId,
        roleId: role.id,
      });
      setPendingRetirement({
        role,
        players: impact.players,
        childRoles: impact.childRoles.length,
        tracks: impact.tracks.length,
      });
    } catch {
      toast.error(t("impactFailed"));
    }
  }

  async function confirmRetirement(replacementRoleId: string | null) {
    if (!pendingRetirement || lockVersion === undefined) return;
    await retire.mutateAsync({
      serverId,
      roleId: pendingRetirement.role.id,
      expectedLockVersion: lockVersion,
      replacementRoleId,
      remove: !replacementRoleId,
    });
    onRetired(pendingRetirement.role.id);
    toast.success(t("retirementAdded"));
  }

  return {
    pendingRetirement,
    clearPendingRetirement: () => setPendingRetirement(null),
    prepareRetirement,
    confirmRetirement,
    retirePending: retire.isPending,
    busy: retire.isPending || retirementImpact.isPending,
  };
}
