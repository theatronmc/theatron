import type { PlaceholderSuggestion } from "@apeyron-engineering/shared-types";

export function normalizePlaceholderSearch(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function groupPlaceholderSuggestions(
  items: PlaceholderSuggestion[],
): Array<[string, PlaceholderSuggestion[]]> {
  const groups = new Map<string, PlaceholderSuggestion[]>();
  for (const item of items) {
    const group = groups.get(item.expansionIdentifier) ?? [];
    group.push(item);
    groups.set(item.expansionIdentifier, group);
  }
  return [...groups.entries()];
}

export function placeholderTemplateMarkers(value: string): string[] {
  return value.match(/<[^<>]+>/g) ?? [];
}

export function selectedTemplatePending(markers: string[], value: string): boolean {
  return markers.some((marker) => value.includes(marker));
}
