import { useTranslations } from "next-intl";
import type {
  PermissionCatalogItemView,
  PermissionNodePresentation,
} from "@apeyron-engineering/shared-types";
import { Badge } from "@/components/ui/badge";
import { normalizePermissionNode } from "@/features/permissions/utils/permission-presentation-model";

export function PermissionNodeLabel({
  node,
  presentation,
  showSummary = false,
}: {
  node: string;
  presentation?: PermissionNodePresentation;
  showSummary?: boolean;
}) {
  if (!presentation) {
    return <p className="min-w-0 flex-1 truncate font-mono text-sm">{node}</p>;
  }

  return (
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-medium">{presentation.label}</p>
      <p className="text-muted-foreground truncate font-mono text-xs">{node}</p>
      {showSummary && (
        <p className="text-muted-foreground mt-1 line-clamp-2 text-xs">
          {presentation.summary}
        </p>
      )}
    </div>
  );
}

export function PermissionKindBadge({
  presentation,
}: {
  presentation?: PermissionNodePresentation;
}) {
  const t = useTranslations("PermissionGrants");
  return presentation?.kind === "capability" ? (
    <Badge>{t("capability")}</Badge>
  ) : null;
}

export function permissionAccessibleName(
  node: string,
  presentation?: PermissionNodePresentation,
) {
  return presentation ? `${presentation.label} (${node})` : node;
}

export function presentationForCatalogItem(
  item: Pick<PermissionCatalogItemView, "node" | "presentation">,
  presentationsByNode: ReadonlyMap<string, PermissionNodePresentation>,
) {
  return (
    item.presentation ??
    presentationsByNode.get(normalizePermissionNode(item.node))
  );
}
