import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { defaultItemBaseAttack, defaultItemMechanicPreset, type ItemMechanicPreset, type ItemMechanicPresetType } from "@apeyron-engineering/shared-types";
import { useFormatLocale } from "@/i18n/use-format-locale";
import { type DisplayType, type DisplayPreset, type Draft, type NumberFormat } from "@/features/studio-items/components/mechanics/mechanic-types";

const STUDIO_HIDDEN_PRESET_TYPES = new Set<ItemMechanicPresetType>([
  "cone",
  "charged-thrust",
]);
export function useMechanicSelection(draft: Draft, disabled: boolean, canUndo: () => boolean) {
  const t = useTranslations("ItemMechanics");
  const locale = useFormatLocale();
  const number: NumberFormat = (value) => (Number.isFinite(value) ? value.toLocaleString(locale) : "—");
  const displayName = (type: DisplayType) => t(`names.${type}`);
  const attackCone = draft.presets.find((preset) => preset.type === "cone");
  const coneAvailable = Boolean(attackCone || draft.catalog?.types.includes("cone"));
  const visiblePresets = draft.presets.filter(
    (preset) => !STUDIO_HIDDEN_PRESET_TYPES.has(preset.type),
  );
  const [selected, setSelected] = useState<DisplayType | null>(
    draft.baseAttack || draft.baseAttackConflict || attackCone
      ? "base-attack"
      : (visiblePresets[0]?.type ?? null),
  );
  const [catalogOpen, setCatalogOpen] = useState<
    "header" | "list" | "empty" | null
  >(null);
  const entries: DisplayPreset[] = [
    ...(draft.baseAttack || draft.baseAttackConflict || attackCone
      ? [{ type: "base-attack" as const }]
      : []),
    ...visiblePresets,
  ];
  const active =
    entries.find((preset) => preset.type === selected) ?? entries[0];
  const activeIndex =
    active && active.type !== "base-attack"
      ? draft.presets.indexOf(active)
      : -1;
  const available: DisplayType[] = [
    ...(!draft.baseAttack && !draft.baseAttackConflict && !attackCone
      ? ["base-attack" as const]
      : []),
    ...(draft.catalog?.types.filter(
      (type) =>
        !STUDIO_HIDDEN_PRESET_TYPES.has(type) &&
        !draft.presets.some((preset) => preset.type === type),
    ) ?? []),
  ];
  const issues = draft.diagnostics.filter(
    (issue) =>
      issue.path === "presets" ||
      (active?.type === "base-attack" && attackCone && (
        issue.path === `presets.${draft.presets.indexOf(attackCone)}` ||
        issue.path.startsWith(`presets.${draft.presets.indexOf(attackCone)}.`)
      )) ||
      issue.path.startsWith(`presets.${activeIndex}.`) ||
      issue.path === `presets.${activeIndex}`,
  );
  const update = (preset: ItemMechanicPreset) =>
    draft.setPresets((current) =>
      current.map((entry) => (entry.type === preset.type ? preset : entry)),
    );
  function addPreset(type: DisplayType) {
    if (type === "base-attack") {
      draft.setBaseAttack(defaultItemBaseAttack());
    } else {
      draft.setPresets((current) =>
        current.some((entry) => entry.type === type)
          ? current
          : [...current, defaultItemMechanicPreset(type)],
      );
    }
    setSelected(type);
    setCatalogOpen(null);
  }

  function remove() {
    if (!active) return;
    if (active.type === "base-attack") {
      if (draft.baseAttackConflict) return;
      const removedAttack = draft.baseAttack;
      const removedCone = attackCone;
      draft.setBaseAttack(null);
      if (removedCone) draft.setPresets((current) => current.filter((preset) => preset.type !== "cone"));
      setSelected(null);
      toast(t("ui.attackRemoved"), {
        action: {
          label: t("ui.undo"),
          onClick: () => {
            if (!canUndo()) return;
            draft.setBaseAttack(removedAttack);
            if (removedCone) draft.setPresets((current) => [...current.filter((preset) => preset.type !== "cone"), removedCone]);
            setSelected("base-attack");
          },
        },
      });
      return;
    }
    const removed = active;
    const index = activeIndex;
    draft.setPresets((current) =>
      current.filter((preset) => preset.type !== removed.type),
    );
    setSelected(null);
    toast(t("ui.mechanicRemoved"), {
      action: {
        label: t("ui.undo"),
        onClick: () => {
          if (!canUndo()) return;
          draft.setPresets((current) => {
            if (current.some((preset) => preset.type === removed.type))
              return current.map((preset) =>
                preset.type === removed.type ? removed : preset,
              );
            const restored = [...current];
            restored.splice(index, 0, removed);
            return restored;
          });
          setSelected(removed.type);
        },
      },
    });
  }
  const addDisabled =
    disabled || draft.loading || draft.stale || !available.length;
  const verifying =
    !draft.stale && !draft.error && !draft.ready && !draft.diagnostics.length;

  return {
    t, number, displayName, attackCone, coneAvailable, setSelected, catalogOpen, setCatalogOpen, entries,
    active, available, issues, update, addPreset, remove, addDisabled, verifying,
  };
}

export type MechanicSelection = ReturnType<typeof useMechanicSelection>;
