"use client";

import { useTranslations } from "next-intl";
import {
  NPC_ENTITY_TYPE_CATALOG,
  npcEntityCategoryName,
  npcEntityDisplayName,
} from "@apeyron-engineering/shared-types";
import { Combobox, type ComboboxItem } from "@/components/ui/combobox";

export function buildQuestEntityItems(
  currentValue: string,
  unsupported: { label: string; group: string },
): ComboboxItem[] {
  const items: ComboboxItem[] = NPC_ENTITY_TYPE_CATALOG.filter((descriptor) => descriptor.runtime.available).map(
    (descriptor) => ({
      value: descriptor.key,
      label: npcEntityDisplayName(descriptor.key),
      group: npcEntityCategoryName(descriptor),
      keywords: [...descriptor.aliases, descriptor.key.replace(/^minecraft:/, "")],
    }),
  );

  if (currentValue && !items.some((item) => item.value === currentValue)) {
    items.unshift({
      value: currentValue,
      label: unsupported.label,
      group: unsupported.group,
      keywords: [currentValue.replace(/^minecraft:/, "")],
    });
  }

  return items;
}

export function QuestEntityPicker({
  value,
  onValueChange,
}: Readonly<{ value: string; onValueChange: (value: string) => void }>) {
  const t = useTranslations("QuestEntityPicker");
  return (
    <Combobox
      items={buildQuestEntityItems(value, { label: t("unsupportedLabel"), group: t("unsupportedGroup") })}
      value={value}
      onValueChange={onValueChange}
      ariaLabel={t("aria")}
      placeholder={t("placeholder")}
      searchPlaceholder={t("search")}
      emptyMessage={t("empty")}
    />
  );
}
