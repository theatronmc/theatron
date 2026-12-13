"use client";

import { useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type {
  PermissionCatalogItemView,
  PermissionRole,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PermissionGrantPanel } from "./permission-grant-panel";
import { PermissionMetaValuePanel } from "./permission-meta-value-panel";
import { PermissionWeightField } from "./permission-number-field";
import { inheritedPermissionGrants } from "@/features/permissions/utils/permission-draft-model";
import type { PermissionPresentationOverlay } from "@/features/permissions/utils/permission-presentation-model";

type RoleSection = "general" | "permissions" | "appearance" | "advanced";

const NO_PARENT_ROLE = "__none__";

interface PermissionRoleEditorProps {
  role: PermissionRole;
  roles: PermissionRole[];
  defaultRoleId: string | null;
  curatedCatalogItems?: PermissionCatalogItemView[];
  catalogItems: PermissionCatalogItemView[];
  presentationOverlay: PermissionPresentationOverlay;
  catalogSearch: string;
  catalogOpen?: boolean;
  catalogPending?: boolean;
  catalogError?: boolean;
  onCatalogOpenChange?: (open: boolean) => void;
  onCatalogRetry?: () => void;
  onCatalogSearchChange: (value: string) => void;
  onChange: (role: PermissionRole) => void;
  onDefaultChange: (selected: boolean) => void;
  onDelete: () => void;
  onRetire: () => void;
  disposable: boolean;
  retirementDisabled: boolean;
}

export function PermissionRoleEditor({
  role,
  roles,
  defaultRoleId,
  curatedCatalogItems,
  catalogItems,
  presentationOverlay,
  catalogSearch,
  catalogOpen,
  catalogPending,
  catalogError,
  onCatalogOpenChange,
  onCatalogRetry,
  onCatalogSearchChange,
  onChange,
  onDefaultChange,
  onDelete,
  onRetire,
  disposable,
  retirementDisabled,
}: PermissionRoleEditorProps) {
  const t = useTranslations("PermissionRoleEditor");
  const [section, setSection] = useState<RoleSection>("general");
  const alternatives = roles.filter((candidate) => candidate.id !== role.id);
  const selectedParent = alternatives.find(
    (candidate) => candidate.id === role.parents[0]?.roleId,
  );
  const inheritedGrants = inheritedPermissionGrants(role, roles);

  return (
    <section
      data-permission-pane
      className="flex h-[640px] min-w-0 flex-col overflow-hidden rounded-lg bg-surface p-4 sm:p-5"
    >
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-4 px-1 pb-4">
        <div>
          <h2 className="text-xl font-semibold">{role.displayName}</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            {role.weight === null
              ? t("summaryNoWeight", { count: role.permissions.length })
              : t("summary", { weight: role.weight, count: role.permissions.length })}
          </p>
        </div>
        {role.id === defaultRoleId && (
          <span className="bg-primary/12 text-primary rounded-full px-3 py-1 text-xs">
            {t("default")}
          </span>
        )}
      </header>
      <Tabs
        value={section}
        onValueChange={(value) => setSection(value as RoleSection)}
        className="min-h-0 flex-1"
      >
        <TabsList
          aria-label={t("sectionsLabel", { name: role.displayName })}
          className="max-w-full shrink-0 overflow-x-auto"
        >
          <TabsTrigger value="general">{t("general")}</TabsTrigger>
          <TabsTrigger value="permissions">{t("permissions")}</TabsTrigger>
          <TabsTrigger value="appearance">{t("appearance")}</TabsTrigger>
          <TabsTrigger value="advanced">{t("advanced")}</TabsTrigger>
        </TabsList>

        <TabsContent
          value="general"
          className="min-h-0 overflow-y-auto pt-5 pr-1"
        >
          <div className="grid gap-5 lg:grid-cols-2">
            <Field label={t("name")} htmlFor={`role-name-${role.id}`}>
              <Input
                id={`role-name-${role.id}`}
                value={role.displayName}
                onChange={(event) =>
                  onChange({ ...role, displayName: event.target.value })
                }
              />
            </Field>
            <PermissionWeightField
              key={role.id}
              id={`role-weight-${role.id}`}
              value={role.weight === null ? "" : String(role.weight)}
              onChange={(weight) =>
                onChange({
                  ...role,
                  weight: weight === "" ? null : Number(weight),
                })
              }
            />
            <Field label={t("inheritsFrom")} htmlFor={`role-parent-${role.id}`}>
              <Select
                value={selectedParent?.id ?? NO_PARENT_ROLE}
                onValueChange={(parentRoleId) =>
                  onChange({
                    ...role,
                    parents:
                      parentRoleId === NO_PARENT_ROLE
                        ? []
                        : [
                            {
                              roleId: parentRoleId,
                              contexts: [],
                              expiresAt: null,
                            },
                          ],
                  })
                }
              >
                <SelectTrigger
                  id={`role-parent-${role.id}`}
                  aria-label={t("inheritsFrom")}
                  className="w-full"
                >
                  <SelectValue>
                    {selectedParent?.displayName ?? t("noRole")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PARENT_ROLE}>{t("noRole")}</SelectItem>
                  {alternatives.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="flex items-center justify-between gap-4 rounded-md bg-background/35 px-4 py-3">
              <div>
                <p className="text-sm font-medium">{t("defaultRole")}</p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {t("defaultRoleHint")}
                </p>
              </div>
              <Switch
                checked={role.id === defaultRoleId}
                onCheckedChange={onDefaultChange}
                aria-label={t("makeDefault", { name: role.displayName })}
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent
          value="permissions"
          className="min-h-0 overflow-y-auto pt-5 pr-1"
        >
          <PermissionGrantPanel
            inheritedGrants={inheritedGrants}
            grants={role.permissions}
            curatedCatalogItems={curatedCatalogItems}
            catalogItems={catalogItems}
            presentationOverlay={presentationOverlay}
            catalogSearch={catalogSearch}
            catalogOpen={catalogOpen}
            catalogPending={catalogPending}
            catalogError={catalogError}
            onCatalogOpenChange={onCatalogOpenChange}
            onCatalogRetry={onCatalogRetry}
            onCatalogSearchChange={onCatalogSearchChange}
            onChange={(permissions) => onChange({ ...role, permissions })}
          />
          {role.permissions.some((grant) => grant.node.includes("*")) && (
            <p className="text-muted-foreground mt-3 text-xs">
              {t("wildcards", {
                nodes: role.permissions
                  .filter((grant) => grant.node.includes("*"))
                  .map((grant) => grant.node)
                  .join(", "),
              })}
            </p>
          )}
        </TabsContent>

        <TabsContent
          value="appearance"
          className="min-h-0 overflow-hidden pt-5 pr-1"
        >
          <PermissionRoleAppearance role={role} onChange={onChange} />
        </TabsContent>

        <TabsContent
          value="advanced"
          className="min-h-0 overflow-y-auto pt-5 pr-1"
        >
          <PermissionRoleManagement
            role={role}
            defaultRoleId={defaultRoleId}
            onDelete={onDelete}
            onRetire={onRetire}
            disposable={disposable}
            retirementDisabled={retirementDisabled}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}

export function PermissionRoleAppearance({
  role,
  onChange,
}: Pick<PermissionRoleEditorProps, "role" | "onChange">) {
  return (
    <div className="grid h-full min-h-0 items-stretch gap-5 lg:grid-cols-2">
      <PermissionMetaValuePanel
        kind="prefix"
        values={role.prefixes}
        onChange={(prefixes) => onChange({ ...role, prefixes })}
      />
      <PermissionMetaValuePanel
        kind="suffix"
        values={role.suffixes}
        onChange={(suffixes) => onChange({ ...role, suffixes })}
      />
    </div>
  );
}

export function PermissionRoleManagement({
  role,
  defaultRoleId,
  onDelete,
  onRetire,
  disposable,
  retirementDisabled,
}: Pick<
  PermissionRoleEditorProps,
  | "role"
  | "defaultRoleId"
  | "onDelete"
  | "onRetire"
  | "disposable"
  | "retirementDisabled"
>) {
  const t = useTranslations("PermissionRoleEditor");
  if (disposable) {
    return (
      <div className="rounded-lg border border-destructive/25 bg-background/35 p-5 sm:p-6">
        <p className="text-destructive-text text-xs font-semibold tracking-[0.12em] uppercase">
          {t("management")}
        </p>
        <div className="mt-4 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="text-lg font-semibold">
              {t("deleteTitle", { name: role.displayName })}
            </h3>
            <p className="text-muted-foreground mt-2 max-w-2xl text-sm">
              {t("deleteBody")}
            </p>
          </div>
          <Button
            type="button"
            variant="destructive"
            className="lg:self-end"
            onClick={onDelete}
          >
            <Trash2 /> {t("deleteRole")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-destructive/25 bg-background/35 p-5 sm:p-6">
      <p className="text-destructive-text text-xs font-semibold tracking-[0.12em] uppercase">
        {t("management")}
      </p>
      <div className="mt-4 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h3 className="text-lg font-semibold">{t("retireTitle", { name: role.displayName })}</h3>
          <p className="text-muted-foreground mt-2 max-w-2xl text-sm">
            {t("retireBody")}
          </p>
          {role.id === defaultRoleId && (
            <p className="text-destructive-text mt-3 text-sm">
              {t("chooseOtherDefault")}
            </p>
          )}
          {retirementDisabled && role.id !== defaultRoleId && (
            <p className="text-muted-foreground mt-3 text-xs">
              {t("saveFirst")}
            </p>
          )}
        </div>
        <Button
          type="button"
          variant="destructive"
          className="lg:self-end"
          disabled={retirementDisabled || role.id === defaultRoleId}
          onClick={onRetire}
        >
          <Trash2 /> {t("startRetirement")}
        </Button>
      </div>
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}
