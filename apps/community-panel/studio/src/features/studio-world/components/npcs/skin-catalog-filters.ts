export interface SkinCatalogFilterItem {
  value: string;
  label: string;
  [key: string]: unknown;
}

export function categoryLabel(value: string): string {
  return value
    .replaceAll(/[-_]/g, " ")
    .replace(/^./, first => first.toUpperCase());
}

function filterItems(values: string[], allLabel: string): SkinCatalogFilterItem[] {
  return [
    { value: "all", label: allLabel },
    ...values.map(value => ({ value, label: categoryLabel(value) })),
  ];
}

export function categoryFilterItems(categories: string[], allLabel: string): SkinCatalogFilterItem[] {
  return filterItems(categories, allLabel);
}

export function subcategoryFilterItems(subcategories: string[], allLabel: string): SkinCatalogFilterItem[] {
  return filterItems(subcategories, allLabel);
}
