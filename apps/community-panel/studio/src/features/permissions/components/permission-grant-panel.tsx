"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useFormatLocale } from "@/i18n/use-format-locale";
import type {
  PermissionCatalogItemView,
  PermissionGrant,
  PermissionNodePresentation,
} from "@apeyron-engineering/shared-types";
import { Ban, Check, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PermissionCatalogBrowser } from "./permission-catalog-browser";
import { formatContexts } from "@/features/permissions/utils/permission-form-values";
import type { InheritedPermissionGrant } from "@/features/permissions/utils/permission-draft-model";
import {
  PermissionKindBadge,
  PermissionNodeLabel,
  permissionAccessibleName,
} from "./permission-node-presentation";
import {
  normalizePermissionNode,
  permissionPresentationMap,
  type PermissionPresentationOverlay,
} from "@/features/permissions/utils/permission-presentation-model";

interface PermissionGrantPanelProps {
  inheritedGrants?: InheritedPermissionGrant[];
  grants: PermissionGrant[];
  curatedCatalogItems?: PermissionCatalogItemView[];
  catalogItems: PermissionCatalogItemView[];
  presentationOverlay: PermissionPresentationOverlay;
  catalogSearch: string;
  catalogOpen?: boolean;
  catalogPending?: boolean;
  catalogError?: boolean;
  onCatalogOpenChange?: (open: boolean) => void;
  onCatalogSearchChange: (value: string) => void;
  onCatalogRetry?: () => void;
  onChange: (grants: PermissionGrant[]) => void;
}

export function PermissionGrantPanel({
  inheritedGrants = [],
  grants,
  catalogItems,
  curatedCatalogItems = catalogItems,
  presentationOverlay,
  catalogSearch,
  catalogOpen,
  catalogPending = false,
  catalogError = false,
  onCatalogOpenChange,
  onCatalogSearchChange,
  onCatalogRetry,
  onChange,
}: PermissionGrantPanelProps) {
  const t = useTranslations("PermissionGrants");
  const presentationsByNode = useMemo(
    () => permissionPresentationMap(presentationOverlay),
    [presentationOverlay.authoritative, presentationOverlay.transient],
  );
  const assignedNodes = useMemo(
    () => new Set(grants.map((grant) => normalizePermissionNode(grant.node))),
    [grants],
  );

  return (
    <section className="flex min-h-0 flex-col">
      <PermissionCatalogBrowser
        assignedNodes={assignedNodes}
        curatedItems={curatedCatalogItems}
        searchItems={catalogItems}
        presentationsByNode={presentationsByNode}
        search={catalogSearch}
        open={catalogOpen}
        pending={catalogPending}
        error={catalogError}
        onOpenChange={onCatalogOpenChange}
        onSearchChange={onCatalogSearchChange}
        onRetry={onCatalogRetry}
        onAdd={add}
      />
      <div className="scroll-fade-y mt-2 grid min-h-0 gap-2 overflow-y-auto pt-3 pr-1 pb-4 [--scroll-fade-bottom:1rem] [--scroll-fade-top:0.75rem]">
        {inheritedGrants.map(
          ({ grant, sourceRoleId, sourceRoleName }, index) => (
            <PermissionGrantRow
              key={`${sourceRoleId}-${grant.node}-${index}`}
              grant={grant}
              presentation={presentationsByNode.get(
                normalizePermissionNode(grant.node),
              )}
              sourceRoleName={sourceRoleName}
            />
          ),
        )}
        {grants.map((grant, index) => (
          <PermissionGrantRow
            key={`${grant.node}-${index}`}
            grant={grant}
            presentation={presentationsByNode.get(
              normalizePermissionNode(grant.node),
            )}
            onToggle={() =>
              onChange(
                grants.map((current, currentIndex) =>
                  currentIndex === index
                    ? { ...current, value: !current.value }
                    : current,
                ),
              )
            }
            onRemove={() =>
              onChange(grants.filter((_, current) => current !== index))
            }
          />
        ))}
        {grants.length === 0 && inheritedGrants.length === 0 && (
          <div className="text-muted-foreground flex min-h-52 items-center justify-center rounded-md bg-background/30 p-8 text-center text-sm">
            {t("empty")}
          </div>
        )}
      </div>
    </section>
  );

  function add(
    item: Pick<PermissionCatalogItemView, "node" | "presentation">,
    presentation?: PermissionNodePresentation,
  ) {
    const node = item.node;
    if (!node || assignedNodes.has(normalizePermissionNode(node))) return;
    if (presentation) presentationOverlay.onSelect(presentation);
    onChange([...grants, { node, value: true, contexts: [], expiresAt: null }]);
  }
}

function PermissionGrantRow({
  grant,
  presentation,
  sourceRoleName,
  onToggle,
  onRemove,
}: {
  grant: PermissionGrant;
  presentation?: PermissionNodePresentation;
  sourceRoleName?: string;
  onToggle?: () => void;
  onRemove?: () => void;
}) {
  const t = useTranslations("PermissionGrants");
  const locale = useFormatLocale();
  const inherited = sourceRoleName !== undefined;
  const action = grant.value ? t("allow") : t("deny");
  const permissionName = permissionAccessibleName(grant.node, presentation);

  return (
    <article className="flex items-center gap-3 rounded-[18px] bg-background/40 px-3 py-3">
      <button
        type="button"
        aria-label={
          inherited
            ? t("toggleInherited", { action, name: permissionName, role: sourceRoleName })
            : t("toggle", { action, name: permissionName })
        }
        aria-pressed={grant.value}
        disabled={inherited}
        onClick={onToggle}
        className={
          grant.value
            ? "bg-status-online/15 text-status-online flex h-9 min-w-24 items-center justify-center gap-2 rounded-full px-3 text-xs font-medium"
            : "bg-destructive/15 text-destructive-text flex h-9 min-w-24 items-center justify-center gap-2 rounded-full px-3 text-xs font-medium"
        }
      >
        {grant.value ? (
          <Check className="size-4" />
        ) : (
          <Ban className="size-4" />
        )}
        {action}
      </button>
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
        <PermissionNodeLabel node={grant.node} presentation={presentation} />
        <PermissionKindBadge presentation={presentation} />
        {presentation?.risk === "critical" && (
          <Badge tone="danger">{t("critical")}</Badge>
        )}
        {sourceRoleName && (
          <span className="bg-surface-raised text-muted-foreground ml-auto rounded-full px-2.5 py-1 text-[11px] font-medium">
            {t("inheritedFrom", { role: sourceRoleName })}
          </span>
        )}
        {(grant.contexts.length > 0 || grant.expiresAt) && (
          <p className="text-muted-foreground mt-1 w-full truncate text-xs">
            {grant.contexts.length
              ? formatContexts(grant.contexts)
              : t("allContexts")}
            {grant.expiresAt
              ? ` · ${t("until", { date: new Date(grant.expiresAt).toLocaleString(locale) })}`
              : ""}
          </p>
        )}
      </div>
      {onRemove && (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("remove", { name: permissionName })}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      )}
    </article>
  );
}
