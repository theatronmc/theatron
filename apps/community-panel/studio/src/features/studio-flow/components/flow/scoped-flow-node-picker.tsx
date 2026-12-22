"use client";

import { useTranslations } from "next-intl";
import type { FlowNodeSpec } from "@apeyron-engineering/shared-types";
import { AuthoringPickerDialog, type AuthoringPickerItem } from "@/features/authoring-kernel/public";
import {
  lockedPickerFields,
  useFlowNodeLock,
  type FlowNodeLock,
} from "@/features/studio-flow/hooks/use-flow-node-lock";
import {
  STUDIO_FLOW_GROUPS,
  studioFlowGroup,
  visibleStudioFlowSpecs,
  type StudioFlowGroup,
} from "./studio-flow-contract";
import { flowNodePresentation } from "./flow-editor-presentation";
import { useFlowNodeText } from "./flow-node-text";

export function ScopedFlowNodePicker({
  open,
  specs,
  onPick,
  onClose,
}: Readonly<{
  open: boolean;
  specs: readonly FlowNodeSpec[];
  onPick: (spec: FlowNodeSpec) => void;
  onClose: () => void;
}>) {
  const lockOf = useFlowNodeLock();
  const t = useTranslations("FlowScoped");
  const nodeText = useFlowNodeText();
  const groupLabel = (group: StudioFlowGroup) =>
    t(`picker.groups.${group.toLowerCase() as Lowercase<StudioFlowGroup>}`);
  return (
    <AuthoringPickerDialog
      open={open}
      title={t("picker.title")}
      searchPlaceholder={t("picker.search")}
      emptyLabel={t("picker.empty")}
      groupOrder={STUDIO_FLOW_GROUPS.map(groupLabel)}
      items={flowPickerItems(visibleStudioFlowSpecs(specs), lockOf, nodeText, groupLabel, t("picker.personalBadge"))}
      onPick={onPick}
      onClose={onClose}
    />
  );
}

function flowPickerItems(
  specs: FlowNodeSpec[],
  lockOf: (nodeType: string) => FlowNodeLock | null,
  nodeText: ReturnType<typeof useFlowNodeText>,
  groupLabel: (group: StudioFlowGroup) => string,
  personalBadge: string,
): Array<AuthoringPickerItem<FlowNodeSpec>> {
  return specs.map((spec) => ({
    id: spec.type,
    label: nodeText.kindLabel(spec.type, spec.label),
    hint: nodeText.kindHint(spec.type, spec.hint),
    group: groupLabel(studioFlowGroup(spec)),
    value: spec,
    icon: flowNodePresentation(spec.type, spec.category).icon,
    badge: spec.type.startsWith("action.player-") ? personalBadge : undefined,
    ...lockedPickerFields(lockOf(spec.type)),
  }));
}
