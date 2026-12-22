"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { AuthoringPickerDialog, type AuthoringPickerItem } from "@/features/authoring-kernel/public";
import { globalGameplayEventDescriptor, type FlowPageNodeSpec } from "@apeyron-engineering/shared-types";
import { lockedPickerFields, type FlowNodeLock } from "@/features/studio-flow/hooks/use-flow-node-lock";
import type { useFlowPageExtensionCatalog } from "@/features/studio-flow/hooks/use-flow-page-extension-catalog";
import {
  creatableFlowPageNodeSpecs,
  flowNodePickerGroup,
  flowNodePickerGroupOrder,
  flowNodePresentation,
} from "@/features/studio-flow/components/flow/flow-editor-presentation";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";

interface CanvasNodePickerProps {
  open: boolean;
  serverId?: string;
  catalog: ReturnType<typeof useFlowPageExtensionCatalog>;
  extensionRows: AuthoringPickerItem<FlowPageNodeSpec | null>[];
  lockOf: (nodeType: string) => FlowNodeLock | null;
  onPick: (spec: FlowPageNodeSpec) => void;
  onClose: () => void;
}

export function CanvasNodePicker({
  open,
  serverId,
  catalog,
  extensionRows,
  lockOf,
  onPick,
  onClose,
}: Readonly<CanvasNodePickerProps>) {
  const t = useTranslations("FlowCanvas");
  const extensionT = useTranslations("FlowExtensionNodes");
  const { t: nodesT, kindLabel, pickerHint } = useFlowNodeText();

  return (
    <AuthoringPickerDialog
      open={open}
      title={t("pickerTitle")}
      searchPlaceholder={t("pickerSearch")}
      groupOrder={flowNodePickerGroupOrder(nodesT)}
      items={[
        ...creatableFlowPageNodeSpecs().map((spec) => ({
          id: spec.type,
          label: kindLabel(spec.type, spec.label),
          hint: pickerHint(spec.type, spec.hint),
          searchTerms: globalGameplayEventDescriptor(spec.type)?.searchTerms,
          group: flowNodePickerGroup(spec.type, spec.category, nodesT),
          value: spec,
          icon: flowNodePresentation(spec.type, spec.category).icon,
          ...lockedPickerFields(lockOf(spec.type)),
        })),
        ...extensionRows,
      ]}
      status={
        serverId && catalog.isError ? (
          <div className="flex items-center justify-between gap-3 px-1 pb-3 text-sm" role="status">
            <span>{extensionT("failed")}</span>
            <Button variant="outline" size="sm" onClick={() => void catalog.refetch()}>
              {extensionT("retry")}
            </Button>
          </div>
        ) : null
      }
      onPick={(spec) => {
        if (spec) onPick(spec);
      }}
      onClose={onClose}
    />
  );
}
