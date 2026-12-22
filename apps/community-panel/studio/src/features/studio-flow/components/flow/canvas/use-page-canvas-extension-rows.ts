import { useTranslations } from "next-intl";
import { Puzzle } from "lucide-react";
import {
  extensionEntryNodeConfigFromCatalogItem,
  extensionEntryNodeSpec,
  triggerPlayerAttribution,
  type FlowPageBody,
  type FlowPageNodeSpec,
} from "@apeyron-engineering/shared-types";
import type { AuthoringPickerItem } from "@/features/authoring-kernel/public";
import { useFlowPageExtensionCatalog } from "@/features/studio-flow/hooks/use-flow-page-extension-catalog";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

type ExtensionT = ReturnType<typeof useTranslations<"FlowExtensionNodes">>;
type ExtensionCatalog = ReturnType<typeof useFlowPageExtensionCatalog>;

function extensionPickerRows(
  catalog: ExtensionCatalog,
  playerNotGuaranteed: boolean,
  extensionT: ExtensionT,
): AuthoringPickerItem<FlowPageNodeSpec | null>[] {
  const rows: AuthoringPickerItem<FlowPageNodeSpec | null>[] = (catalog.data ?? []).flatMap((item) => {
    // The curated Flow specs supply the Theatron rows. Keep catalog entries for existing node settings.
    if (item.origin !== "local") return [];
    const spec = extensionEntryNodeSpec({ ...extensionEntryNodeConfigFromCatalogItem(item) });
    if (!spec) return [];
    const disabled = item.requiresPlayerEvent && playerNotGuaranteed;
    return [
      {
        id: `extension:${item.entryId}`,
        label: item.label,
        hint: disabled ? extensionT("requiresPlayer") : item.description,
        disabled,
        disabledReason: disabled ? extensionT("requiresPlayer") : undefined,
        searchTerms: [item.extensionId, item.entryId],
        group: extensionT("fromExtension", { extension: item.extensionId }),
        value: spec,
        icon: Puzzle,
        badge: extensionT("local"),
      },
    ];
  });
  for (const local of catalog.unavailable) {
    const reason = local.reason ? extensionT("unavailableReason", { reason: local.reason }) : extensionT("unavailable");
    rows.push({
      id: `unavailable:${local.id}`,
      label: local.id,
      hint: reason,
      disabledReason: reason,
      group: extensionT("fromExtension", { extension: local.id }),
      value: null,
      icon: Puzzle,
      badge: extensionT("local"),
      disabled: true,
    });
  }
  return rows;
}

/** Load the extension catalog while it is needed and turn it into picker rows. */
export function usePageCanvasExtensionRows({
  page,
  serverId,
  pickerOpen,
  selectedExtension,
}: {
  page: FlowPageBody;
  serverId: string | undefined;
  pickerOpen: boolean;
  selectedExtension: ReturnType<typeof usePageCanvasState>["selectedExtension"];
}) {
  const extensionT = useTranslations("FlowExtensionNodes");
  const catalog = useFlowPageExtensionCatalog(serverId, pickerOpen || Boolean(selectedExtension));
  const pageTriggers = page.nodes.map(triggerPlayerAttribution).filter((attribution) => attribution !== undefined);
  const playerNotGuaranteed = pageTriggers.length > 0 && !pageTriggers.includes("required");
  return { catalog, extensionRows: extensionPickerRows(catalog, playerNotGuaranteed, extensionT) };
}
