"use client";

import type { PermissionDraft, PermissionNodePresentation, PermissionRole } from "@apeyron-engineering/shared-types";
import { Plus, Shield } from "lucide-react";
import { useTranslations } from "next-intl";
import { CrossFade } from "@/components/motion/cross-fade";
import { Button } from "@/components/ui/button";
import { PermissionRoleEditor } from "@/features/permissions/components/permission-role-editor";
import { PermissionRoleList } from "@/features/permissions/components/permission-role-list";
import type { PermissionRoleEditorCatalogProps } from "@/features/permissions/hooks/use-permission-catalog-browser";

export function PermissionRolesTab({
  draft,
  selectedRole,
  selectedRoleId,
  catalog,
  authoritativePresentations,
  transientPresentations,
  lockedRoleIds,
  retirementDisabled,
  onSelectRole,
  onCreateRole,
  onSelectPresentation,
  onChangeRole,
  onDefaultChange,
  onDeleteRole,
  onRetireRole,
}: Readonly<{
  draft: PermissionDraft;
  selectedRole: PermissionRole | null;
  selectedRoleId: string | null;
  catalog: PermissionRoleEditorCatalogProps;
  authoritativePresentations: PermissionNodePresentation[];
  transientPresentations: PermissionNodePresentation[];
  lockedRoleIds: string[];
  retirementDisabled: boolean;
  onSelectRole: (roleId: string) => void;
  onCreateRole: () => void;
  onSelectPresentation: (presentation: PermissionNodePresentation) => void;
  onChangeRole: (role: PermissionRole) => void;
  onDefaultChange: (roleId: string | null) => void;
  onDeleteRole: (role: PermissionRole) => void;
  onRetireRole: (role: PermissionRole) => void;
}>) {
  const t = useTranslations("ServerPermissionsPage");
  return (
    <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(20rem,0.62fr)_minmax(0,1fr)]">
      <PermissionRoleList
        roles={draft.roles}
        defaultRoleId={draft.defaultRoleId}
        selectedRoleId={selectedRoleId}
        onSelect={onSelectRole}
        onCreate={onCreateRole}
      />
      {selectedRole ? (
        <CrossFade contentKey={selectedRole.id} className="min-w-0">
          <PermissionRoleEditor
            role={selectedRole}
            roles={draft.roles}
            defaultRoleId={draft.defaultRoleId}
            {...catalog}
            presentationOverlay={{
              authoritative: authoritativePresentations,
              transient: transientPresentations,
              onSelect: onSelectPresentation,
            }}
            onChange={onChangeRole}
            onDefaultChange={(selected) => onDefaultChange(selected ? selectedRole.id : null)}
            onDelete={() => onDeleteRole(selectedRole)}
            onRetire={() => onRetireRole(selectedRole)}
            disposable={!lockedRoleIds.includes(selectedRole.id)}
            retirementDisabled={retirementDisabled}
          />
        </CrossFade>
      ) : (
        <section className="bg-surface flex h-[640px] flex-col items-center justify-center gap-4 rounded-[28px] p-8 text-center">
          <Shield className="text-muted-foreground size-8 opacity-60" />
          <div className="space-y-1">
            <h3 className="font-medium">{draft.roles.length === 0 ? t("noRoles") : t("noRoleSelected")}</h3>
            <p className="text-muted-foreground max-w-sm text-sm">
              {draft.roles.length === 0 ? t("noRolesHint") : t("noRoleSelectedHint")}
            </p>
          </div>
          <Button type="button" className="px-8" onClick={onCreateRole}>
            <Plus /> {t("newRole")}
          </Button>
        </section>
      )}
    </div>
  );
}
