import { type InterfaceLanguage, type NpcEntityTypeDescriptor, npcEntityCategoryName, npcEntityDisplayName } from "@apeyron-engineering/shared-types";

export interface NpcEntityTypeOption {
  value: string;
  label: string;
  category: string;
  aliases: string[];
  legacy: boolean;
}

const LEGACY_CATEGORY = "To replace";

export interface NpcEntityTypeText {
  language: InterfaceLanguage;
  unsupported: string;
  legacyCategory: string;
}

const CATEGORY_ORDER = [
  "Players",
  "Inhabitants",
  "Animals",
  "Aquatic mobs",
  "Flying mobs",
  "Hostile mobs",
  "Special mobs",
  LEGACY_CATEGORY,
];

function categoryRank(category: string): number {
  const rank = CATEGORY_ORDER.indexOf(category);
  return rank < 0 ? CATEGORY_ORDER.length : rank;
}

export function buildNpcEntityTypeOptions(
  descriptors: readonly NpcEntityTypeDescriptor[],
  currentValue: string,
  text: NpcEntityTypeText,
): NpcEntityTypeOption[] {
  const italian = text.language === "it";
  const options: Array<NpcEntityTypeOption & { rank: number }> = descriptors
    .filter(descriptor => descriptor.runtime.available)
    .map(descriptor => ({
      value: descriptor.key,
      label: italian && descriptor.labelIt ? descriptor.labelIt : npcEntityDisplayName(descriptor.key),
      category: italian && descriptor.categoryIt ? descriptor.categoryIt : npcEntityCategoryName(descriptor),
      rank: categoryRank(npcEntityCategoryName(descriptor)),
      aliases: [...descriptor.aliases],
      legacy: false,
    }))
    .sort((left, right) => (
      left.rank - right.rank
      || left.label.localeCompare(right.label, text.language)
    ));

  if (currentValue && !options.some(option => option.value === currentValue)) {
    options.unshift({
      value: currentValue,
      label: text.unsupported,
      category: text.legacyCategory,
      rank: CATEGORY_ORDER.length - 1,
      aliases: [],
      legacy: true,
    });
  }

  return options.map(({ value, label, category, aliases, legacy }) => ({ value, label, category, aliases, legacy }));
}

export function npcEntityTypeLabel(
  value: string,
  options: readonly NpcEntityTypeOption[],
  unsupported: string,
): string {
  return options.find(option => option.value === value)?.label ?? unsupported;
}
