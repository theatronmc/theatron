import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { FlowPortSpec } from "@apeyron-engineering/shared-types";

/** Localize registry labels and preserve the original wording for unknown entries. */
export type FlowNodesT = ReturnType<typeof useTranslations<"FlowNodes">>;

export function nodeKindKey(type: string): string {
  return type.replaceAll(".", "-");
}

export function labelSlug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function known(t: FlowNodesT, key: string): string | undefined {
  return t.has(key as never) ? t(key as never) : undefined;
}

export function nodeKindLabel(t: FlowNodesT, type: string, fallback: string): string {
  return known(t, `kinds.${nodeKindKey(type)}.label`) ?? fallback;
}

export function nodeKindHint(t: FlowNodesT, type: string, fallback: string): string {
  return known(t, `kinds.${nodeKindKey(type)}.hint`) ?? fallback;
}

export function nodePickerHint(t: FlowNodesT, type: string, fallback: string): string {
  return type === "npc" ? t("paletteNpcHint") : nodeKindHint(t, type, fallback);
}

export function nodePortLabel(t: FlowNodesT, label: string): string {
  return known(t, `ports.${labelSlug(label)}`) ?? label;
}

export function nodeFieldLabel(t: FlowNodesT, label: string): string {
  return known(t, `labels.${labelSlug(label)}`) ?? label;
}

export function useFlowNodeText() {
  const t = useTranslations("FlowNodes");
  return useMemo(
    () => ({
      t,
      kindLabel: (type: string, fallback: string) => nodeKindLabel(t, type, fallback),
      kindHint: (type: string, fallback: string) => nodeKindHint(t, type, fallback),
      pickerHint: (type: string, fallback: string) => nodePickerHint(t, type, fallback),
      portLabel: (port: Pick<FlowPortSpec, "label">) => nodePortLabel(t, port.label),
      fieldLabel: (label: string) => nodeFieldLabel(t, label),
    }),
    [t],
  );
}
