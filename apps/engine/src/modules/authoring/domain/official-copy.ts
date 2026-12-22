import { type ContentDefinitionDocument, type ContentRecipe } from "@apeyron-engineering/shared-types";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

export function canonicalDocumentJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalDocumentJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort(compareCodeUnits)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalDocumentJson((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export const EDITABLE_PATHS = ["presentation.name", "presentation.nameStyle", "recipes"] as const;

export function rewriteItemKey<T>(value: T, from: string, to: string): T {
  if (from === to) return value;
  if (Array.isArray(value)) return value.map((entry) => rewriteItemKey(entry, from, to)) as T;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.kind === "theatron:item" && record.key === from) return { ...record, key: to } as T;
    return Object.fromEntries(
      Object.entries(record).map(([key, entry]) => [key, rewriteItemKey(entry, from, to)]),
    ) as T;
  }
  return value;
}

function ingredientsOf(recipe: ContentRecipe) {
  if (recipe.type === "shaped") return Object.values(recipe.ingredients);
  return recipe.type === "shapeless" ? recipe.ingredients : [recipe.ingredient];
}

export function splitCopyRecipes(recipes: ContentRecipe[]): {
  kept: ContentRecipe[];
  dropped: Array<{ recipeId: string; missingIngredient: string }>;
} {
  const kept: ContentRecipe[] = [];
  const dropped: Array<{ recipeId: string; missingIngredient: string }> = [];
  for (const recipe of recipes) {
    const ingredients = ingredientsOf(recipe);
    const foreign = ingredients.find((ingredient) => ingredient.type !== "material" && ingredient.type !== "tag");
    if (foreign)
      dropped.push({
        recipeId: recipe.id,
        missingIngredient: foreign.type === "content" ? foreign.contentId : JSON.stringify(foreign),
      });
    else kept.push(recipe);
  }
  return { kept, dropped };
}

export function findLockedChange(pinned: ContentDefinitionDocument, next: ContentDefinitionDocument): string | null {
  const strip = (document: ContentDefinitionDocument): Record<string, unknown> => {
    let rest: Record<string, unknown> = { ...(document as unknown as Record<string, unknown>) };
    delete rest.id;
    for (const path of EDITABLE_PATHS) rest = withValueAt(rest, path, undefined);
    if (Array.isArray(rest.assets))
      rest.assets = Object.fromEntries((rest.assets as Array<{ id: string }>).map((asset) => [asset.id, asset]));
    return rest;
  };
  return firstDifference(strip(pinned), strip(next), "");
}

export function valueAt(body: Record<string, unknown>, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (value, key) => (value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined),
      body,
    );
}

export function withValueAt(body: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const dot = path.indexOf(".");
  const next = { ...body };
  if (dot < 0) {
    if (value === undefined) delete next[path];
    else next[path] = value;
    return next;
  }
  const head = path.slice(0, dot);
  next[head] = withValueAt({ ...(body[head] as Record<string, unknown> | undefined) }, path.slice(dot + 1), value);
  return next;
}

export function keepWorkspaceEdits(
  current: Record<string, unknown>,
  before: Record<string, unknown> | null,
  next: Record<string, unknown>,
): Record<string, unknown> {
  let merged = next;
  for (const path of EDITABLE_PATHS) {
    const mine = valueAt(current, path);
    if (before && canonicalDocumentJson(mine) === canonicalDocumentJson(valueAt(before, path))) continue;
    merged = withValueAt(merged, path, mine);
  }
  return merged;
}

function presentValue(value: unknown): unknown {
  return Array.isArray(value) && value.length === 0 ? undefined : value;
}

function firstDifference(rawPinned: unknown, rawNext: unknown, path: string): string | null {
  const pinned = presentValue(rawPinned);
  const next = presentValue(rawNext);
  if (canonicalDocumentJson(pinned) === canonicalDocumentJson(next)) return null;
  if (Array.isArray(pinned) || Array.isArray(next)) return path || "body";
  if (
    pinned &&
    next &&
    typeof pinned === "object" &&
    typeof next === "object" &&
    !Array.isArray(pinned) &&
    !Array.isArray(next)
  ) {
    const left = pinned as Record<string, unknown>;
    const right = next as Record<string, unknown>;
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort(compareCodeUnits)) {
      if (left[key] === undefined && right[key] === undefined) continue;
      const found = firstDifference(left[key], right[key], path ? `${path}.${key}` : key);
      if (found) return found;
    }
    return path || "body";
  }
  return path || "body";
}
