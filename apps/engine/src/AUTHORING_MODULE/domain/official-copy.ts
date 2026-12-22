import {
  ITEM_EVENT_ROOTS,
  ITEM_PLACED_ROOTS,
  type ContentDefinitionDocument,
  type ContentRecipe,
} from "@apeyron-engineering/shared-types";

/** Canonical JSON: sorted keys, no whitespace, `undefined` members omitted — so two bodies compare by bytes. */
export function canonicalDocumentJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalDocumentJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalDocumentJson((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** The three places a locked copy may differ from its pinned version (ADR-0139 §5). */
export const EDITABLE_PATHS = ["presentation.name", "presentation.nameStyle", "recipes"] as const;

/**
 * Replaces every reference to the Platform Item's own key with the copy's: a Platform Item's graphs name
 * `theatron:<slug>` as their item; the copy names the key the buyer's tenant allocated.
 */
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

const OWNED_ENTRIES = new Set<string>([...ITEM_EVENT_ROOTS, ...ITEM_PLACED_ROOTS, "theatron:item.use"]);

/**
 * The Item events and admissions of a Platform Item's bindings that do not name the Item itself
 * (`theatron:<slug>`, the key `rewriteItemKey` re-aims at a copy's own). Such a binding could never
 * run on a copy: the workspace publication would refuse it, so the Platform Item refuses it first.
 */
export function foreignItemBindingNodes(
  document: Pick<ContentDefinitionDocument, "interactions">,
  ownKey: string,
): Array<{ path: string; key: string }> {
  const found: Array<{ path: string; key: string }> = [];
  (document.interactions ?? []).forEach((binding, index) => {
    (binding.program?.nodes ?? []).forEach((node, nodeIndex) => {
      if (!OWNED_ENTRIES.has(node.entryId)) return;
      const item = (node.configuration as { item?: { kind?: unknown; key?: unknown } } | undefined)?.item;
      const key = typeof item?.key === "string" ? item.key : "";
      if (item?.kind !== "theatron:item" || key !== ownKey)
        found.push({ path: `interactions.${index}.program.nodes.${nodeIndex}`, key });
    });
  });
  return found;
}

/** A copy keeps a recipe only when every ingredient is vanilla: a material or a tag. */
export function splitCopyRecipes(recipes: ContentRecipe[]): {
  kept: ContentRecipe[];
  dropped: Array<{ recipeId: string; missingIngredient: string }>;
} {
  const kept: ContentRecipe[] = [];
  const dropped: Array<{ recipeId: string; missingIngredient: string }> = [];
  for (const recipe of recipes) {
    const ingredients =
      recipe.type === "shaped"
        ? Object.values(recipe.ingredients)
        : recipe.type === "shapeless"
          ? recipe.ingredients
          : [recipe.ingredient];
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

/**
 * The first path where `next` departs from the pinned body outside the editable ones, or null.
 * Both are compared under canonical JSON with the Platform Item's key rewritten to the copy's, so an
 * asset differs by its sha256 and a graph by its nodes, never by key spelling.
 */
export function findLockedChange(pinned: ContentDefinitionDocument, next: ContentDefinitionDocument): string | null {
  const strip = (document: ContentDefinitionDocument): Record<string, unknown> => {
    let rest: Record<string, unknown> = { ...(document as unknown as Record<string, unknown>) };
    delete rest.id;
    for (const path of EDITABLE_PATHS) rest = withValueAt(rest, path, undefined);
    // Bindings are a set keyed by id: the editor writes them in its own order; each must still match by sha256, slot, sourceRef, forModel.
    if (Array.isArray(rest.assets))
      rest.assets = Object.fromEntries((rest.assets as Array<{ id: string }>).map((asset) => [asset.id, asset]));
    return rest;
  };
  return firstDifference(strip(pinned), strip(next), "");
}

/** The value at a dotted path of a body (`presentation.name`), or undefined. */
export function valueAt(body: Record<string, unknown>, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (value, key) => (value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined),
      body,
    );
}

/** A copy of `body` with `value` at a dotted path, or that path removed when `value` is undefined. */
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

/**
 * `next` (the version a copy moves to), with each editable path the workspace changed taken from
 * `current` (the copy as it is): changed means it differs from `before`, the version the copy was
 * pinned to. Without `before`, every editable path is the workspace's.
 */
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

/**
 * The tenant editor's binding order (Sprint 182's `customItemDocument`): base textures by slot, the
 * base model, then each variant's model followed by its textures by slot; anything else after. A
 * version frozen in this order round-trips the copy's first PATCH byte for byte.
 */
export function canonicalAssetOrder<
  T extends {
    assets: Array<{ id: string; kind: string; slot?: string; forModel?: string }>;
    presentation: { variants?: Array<{ model: string }> };
  },
>(body: T): T {
  const layer = (slot?: string) => Number((slot ?? "layer0").replace(/^layer/, "")) || 0;
  const variantModels = (body.presentation.variants ?? []).map((variant) => variant.model);
  const isBaseTexture = (asset: T["assets"][number]) => asset.kind === "texture" && asset.forModel === undefined;
  const isBaseModel = (asset: T["assets"][number]) => asset.kind === "model" && !variantModels.includes(asset.id);
  const ordered = [
    ...body.assets.filter(isBaseTexture).sort((a, b) => layer(a.slot) - layer(b.slot)),
    ...body.assets.filter(isBaseModel),
    ...variantModels.flatMap((model) => [
      ...body.assets.filter((asset) => asset.kind === "model" && asset.id === model),
      ...body.assets
        .filter((asset) => asset.kind === "texture" && asset.forModel === model)
        .sort((a, b) => layer(a.slot) - layer(b.slot)),
    ]),
  ];
  const seen = new Set(ordered.map((asset) => asset.id));
  return { ...body, assets: [...ordered, ...body.assets.filter((asset) => !seen.has(asset.id))] };
}

/** An absent list and an empty one say the same thing; the tenant editor omits what the converter may write as `[]`. */
function presentValue(value: unknown): unknown {
  return Array.isArray(value) && value.length === 0 ? undefined : value;
}

function firstDifference(rawPinned: unknown, rawNext: unknown, path: string): string | null {
  const pinned = presentValue(rawPinned);
  const next = presentValue(rawNext);
  if (canonicalDocumentJson(pinned) === canonicalDocumentJson(next)) return null;
  // A list is named whole (`presentation.lore`, `interactions`): the tenant reads the field, not an index.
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
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      if (left[key] === undefined && right[key] === undefined) continue;
      const found = firstDifference(left[key], right[key], path ? `${path}.${key}` : key);
      if (found) return found;
    }
    return path || "body";
  }
  return path || "body";
}
