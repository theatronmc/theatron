import type { ContentRecipe, ContentValidationIssue, RecipeIngredient } from "./content-definition";
import { isItemMaterial } from "./item-materials";

export const GUIDED_ITEM_RECIPE_ID = "crafting" as const;

export type GuidedItemRecipe = Extract<ContentRecipe, { type: "shaped" }> & {
  id: typeof GUIDED_ITEM_RECIPE_ID;
};

export interface GuidedItemRecipeConflict {
  id: string;
  key: string;
  label: string;
}

export interface GuidedItemRecipeDiagnostic extends ContentValidationIssue {
  conflictingItem?: GuidedItemRecipeConflict;
}

export interface GuidedItemRecipePreflightInput {
  itemId?: string;
  recipe: ContentRecipe | null;
  maxStackSize: number;
}

export interface GuidedItemRecipePreflightResult {
  valid: boolean;
  diagnostics: GuidedItemRecipeDiagnostic[];
  signature?: string;
}

export interface GuidedItemRecipeCandidate {
  id: string;
  key: string;
  label: string;
  carrierMaterial: string;
  recipes: ContentRecipe[];
}

/** Pure Working Draft check shared by Engine preflight and transactional save guards. */
export function evaluateGuidedItemRecipe(
  items: readonly GuidedItemRecipeCandidate[],
  input: GuidedItemRecipePreflightInput,
  unsavedItemKey?: string,
): GuidedItemRecipePreflightResult {
  const current = input.itemId ? items.find((item) => item.id === input.itemId) : undefined;
  const diagnostics = validateGuidedItemRecipe(input.recipe, input.maxStackSize);
  if (input.recipe === null || input.recipe.type !== "shaped") return { valid: diagnostics.length === 0, diagnostics };
  const currentKey = current?.key ?? unsavedItemKey;
  const available = new Map(items.map((item) => [item.key, item]));
  for (const [symbol, ingredient] of Object.entries(input.recipe.ingredients)) {
    if (ingredient.type !== "content") continue;
    const contentKey = canonicalContentKey(ingredient.contentId) ?? ingredient.contentId;
    if (contentKey === currentKey)
      diagnostics.push({
        path: `recipe.ingredients.${symbol}`,
        code: "item.recipe.self-reference",
        message: "An item cannot be an ingredient of itself.",
      });
    else if (!available.has(contentKey))
      diagnostics.push({
        path: `recipe.ingredients.${symbol}`,
        code: "item.recipe.ingredient-unavailable",
        message: "Item not available on this server.",
      });
  }
  const canSign = diagnostics.every(
    (issue) => !["item.recipe.shape", "item.recipe.empty", "item.recipe.ingredient-missing"].includes(issue.code),
  );
  if (!canSign) return { valid: false, diagnostics };
  const runtimeContentIdentity = (contentId: string) => {
    const key = canonicalContentKey(contentId) ?? contentId;
    const carrier = available.get(key)?.carrierMaterial;
    return carrier ? `material:${canonicalMinecraftKey(carrier)}` : `content:${key}`;
  };
  const signature = canonicalGuidedRecipeSignature(input.recipe as GuidedItemRecipe, runtimeContentIdentity);
  for (const item of items) {
    for (const existing of item.recipes) {
      if (item.id === input.itemId && existing.id === GUIDED_ITEM_RECIPE_ID) continue;
      if (existing.type !== "shaped") continue;
      const existingSignature = canonicalGuidedRecipeSignature(
        { ...existing, id: GUIDED_ITEM_RECIPE_ID },
        runtimeContentIdentity,
      );
      if (existingSignature !== signature) continue;
      const conflictingItem = { id: item.id, key: item.key, label: item.label };
      diagnostics.push({
        path: "recipe",
        code: "item.recipe.duplicate",
        message: `Recipe already used by ${item.label}.`,
        conflictingItem,
      });
      return { valid: false, diagnostics, signature };
    }
  }
  return { valid: diagnostics.length === 0, diagnostics, signature };
}

/** Runtime contract defaults recipe yield capacity to one without an explicit component. */
export function guidedItemRecipeMaxStackSize(components: Record<string, unknown> | undefined): number {
  const component = components?.["minecraft:max_stack_size"];
  if (typeof component !== "object" || component === null) return 1;
  const value = (component as { type?: unknown; value?: unknown }).value;
  return (component as { type?: unknown }).type === "integer" &&
    Number.isInteger(value) &&
    (value as number) >= 1 &&
    (value as number) <= 64
    ? (value as number)
    : 1;
}

/** Guided editor accepts one normal shaped recipe and keeps its technical identity hidden. */
export function validateGuidedItemRecipe(
  recipe: ContentRecipe | null,
  maxStackSize: number,
): GuidedItemRecipeDiagnostic[] {
  if (recipe === null) return [];
  const diagnostics: GuidedItemRecipeDiagnostic[] = [];
  const add = (path: string, code: string, message: string) => diagnostics.push({ path, code, message });
  if (recipe.type !== "shaped") {
    add("recipe.type", "item.recipe.type", "The guided recipe must be shaped.");
    return diagnostics;
  }
  if (recipe.id !== GUIDED_ITEM_RECIPE_ID)
    add("recipe.id", "item.recipe.id", `The guided recipe must use the identity ${GUIDED_ITEM_RECIPE_ID}.`);
  if (recipe.permission !== undefined)
    add("recipe.permission", "item.recipe.permission", "The guided recipe does not support permissions.");
  if (!Number.isInteger(maxStackSize) || maxStackSize < 1 || maxStackSize > 64)
    add("maxStackSize", "item.recipe.capacity", "Invalid maximum result stack size.");
  const amount = recipe.resultAmount ?? 1;
  if (!Number.isInteger(amount) || amount < 1 || amount > Math.min(64, maxStackSize))
    add(
      "recipe.resultAmount",
      "item.recipe.result-capacity",
      `The result amount must be between 1 and ${Math.min(64, Math.max(1, maxStackSize))}.`,
    );
  if (
    !Array.isArray(recipe.shape) ||
    recipe.shape.length < 1 ||
    recipe.shape.length > 3 ||
    recipe.shape.some((row) => typeof row !== "string" || row.length < 1 || row.length > 3) ||
    new Set(recipe.shape.map((row) => row.length)).size !== 1
  ) {
    add("recipe.shape", "item.recipe.shape", "Use a rectangular grid from 1×1 to 3×3.");
    return diagnostics;
  }
  const usedSymbols = new Set(
    recipe.shape
      .join("")
      .split("")
      .filter((symbol) => symbol !== " "),
  );
  if (usedSymbols.size === 0) add("recipe", "item.recipe.empty", "Add at least one ingredient.");
  for (const symbol of usedSymbols) {
    const ingredient = recipe.ingredients[symbol];
    if (!ingredient) {
      add(`recipe.ingredients.${symbol}`, "item.recipe.ingredient-missing", "Missing grid ingredient.");
      continue;
    }
    if (ingredient.type === "tag")
      add(
        `recipe.ingredients.${symbol}`,
        "item.recipe.ingredient-type",
        "The guided recipe accepts vanilla items or Custom Items.",
      );
    else if (ingredient.type === "material" && !isItemMaterial(canonicalMinecraftKey(ingredient.material)))
      add(
        `recipe.ingredients.${symbol}`,
        "item.recipe.ingredient-material",
        "Not an item in any supported Minecraft version.",
      );
    else if (ingredient.type === "content" && !canonicalContentKey(ingredient.contentId))
      add(`recipe.ingredients.${symbol}`, "item.recipe.ingredient-content", "Invalid Custom Item Resource Key.");
  }
  for (const symbol of Object.keys(recipe.ingredients)) {
    if (symbol.length !== 1 || symbol === " " || !usedSymbols.has(symbol))
      add(`recipe.ingredients.${symbol}`, "item.recipe.ingredient-unused", "Ingredient not used in the grid.");
  }
  return diagnostics;
}

/** Offset, symbol names and horizontal mirror carry no identity in Minecraft shaped matching. */
export function canonicalGuidedRecipeSignature(
  recipe: GuidedItemRecipe,
  contentIdentity?: (contentId: string) => string,
): string {
  return canonicalShapedRecipeSignature(recipe.shape, (symbol) => {
    const ingredient = recipe.ingredients[symbol];
    return ingredient ? ingredientIdentity(ingredient, contentIdentity) : undefined;
  });
}

/** Shared by guided preflight and publication: trim outer blanks, ignore symbols, accept mirror. */
export function canonicalShapedRecipeSignature(
  shape: readonly string[],
  ingredientAt: (symbol: string) => string | undefined,
): string {
  const rows = trimGrid(
    shape.map((row) => row.split("").map((symbol) => (symbol === " " ? "" : (ingredientAt(symbol) ?? "")))),
  );
  const direct = JSON.stringify(rows);
  const mirror = JSON.stringify(rows.map((row) => [...row].reverse()));
  return `shaped|${direct < mirror ? direct : mirror}`;
}

/** Persist smallest rectangular shape while preserving exact ingredient identities. */
export function normalizeGuidedItemRecipe(recipe: GuidedItemRecipe): GuidedItemRecipe {
  const grid = trimGrid(recipe.shape.map((row) => row.split("")));
  const symbols = new Map<string, string>();
  const ingredients: Record<string, RecipeIngredient> = {};
  let nextCode = "A".charCodeAt(0);
  const shape = grid.map((row) =>
    row
      .map((symbol) => {
        if (symbol === " ") return " ";
        const ingredient = recipe.ingredients[symbol];
        if (!ingredient) return " ";
        const identity = ingredientIdentity(ingredient);
        let normalizedSymbol = symbols.get(identity);
        if (!normalizedSymbol) {
          normalizedSymbol = String.fromCharCode(nextCode++);
          symbols.set(identity, normalizedSymbol);
          ingredients[normalizedSymbol] = normalizedIngredient(ingredient);
        }
        return normalizedSymbol;
      })
      .join(""),
  );
  return {
    id: GUIDED_ITEM_RECIPE_ID,
    type: "shaped",
    shape,
    ingredients,
    resultAmount: recipe.resultAmount ?? 1,
  };
}

export function isGuidedItemRecipe(recipe: ContentRecipe): recipe is GuidedItemRecipe {
  return recipe.id === GUIDED_ITEM_RECIPE_ID;
}

function trimGrid<T>(input: T[][]): T[][] {
  const blank = (value: unknown) => value === "" || value === " ";
  let firstRow = 0;
  let lastRow = input.length - 1;
  while (firstRow <= lastRow && (input[firstRow] ?? []).every(blank)) firstRow += 1;
  while (lastRow >= firstRow && (input[lastRow] ?? []).every(blank)) lastRow -= 1;
  const rows = input.slice(firstRow, lastRow + 1);
  if (!rows.length) return input;
  let first = 0;
  let last = Math.max(...rows.map((row) => row.length)) - 1;
  while (first <= last && rows.every((row) => blank(row[first]))) first += 1;
  while (last >= first && rows.every((row) => blank(row[last]))) last -= 1;
  return rows.map((row) => row.slice(first, last + 1));
}

function ingredientIdentity(ingredient: RecipeIngredient, contentIdentity?: (contentId: string) => string): string {
  if (ingredient.type === "material") return `material:${canonicalMinecraftKey(ingredient.material)}`;
  if (ingredient.type === "content") {
    const key = canonicalContentKey(ingredient.contentId) ?? ingredient.contentId;
    return contentIdentity?.(key) ?? `content:${key}`;
  }
  return `tag:${canonicalMinecraftKey(ingredient.tag)}`;
}

function normalizedIngredient(ingredient: RecipeIngredient): RecipeIngredient {
  if (ingredient.type === "material") return { type: "material", material: canonicalMinecraftKey(ingredient.material) };
  if (ingredient.type === "content")
    return { type: "content", contentId: canonicalContentKey(ingredient.contentId) ?? ingredient.contentId };
  return { type: "tag", tag: canonicalMinecraftKey(ingredient.tag) };
}

function canonicalMinecraftKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  return normalized.includes(":") ? normalized : `minecraft:${normalized}`;
}

function canonicalContentKey(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  const key = normalized.includes(":") ? normalized : `theatron:${normalized}`;
  return /^[a-z0-9._-]+:[a-z0-9._/-]+$/.test(key) ? key : null;
}
