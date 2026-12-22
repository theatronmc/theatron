/** Typed Content behavior shared by the current authoring schema and Flow. */

import {
  RECIPE_COOKING_STATIONS,
  RECIPE_PERMISSION_PATTERN,
  SHAPELESS_GRID_SLOTS,
  expandedShapelessSlots,
  hasEqualWidthRows,
} from "./recipe-rules";
import type { ItemNameStyle } from "./item-name-style";
import type { ItemPresentationVariant } from "./item-presentation-variants";

export interface ContentPresentation {
  nameStyle?: ItemNameStyle;
  /** Editorial catalog copy, not rendered as Minecraft lore. */
  description?: string;
  name: string;
  lore?: string[];
  textureAssetId?: string;
  modelAssetId?: string;
  glint?: boolean;
  tooltip?: boolean;
  /** Presentation Variants (ADR-0138): one model per client-side state, at most 16; the compiler owns the selector tree. */
  variants?: ItemPresentationVariant[];
}

export type RecipeIngredient =
  { type: "material"; material: string } | { type: "content"; contentId: string } | { type: "tag"; tag: string };

/** Carried by every recipe kind. A permission gates the recipe on a real player actor. */
interface ContentRecipeCommon {
  id: string;
  permission?: string;
  resultAmount?: number;
}

export type ContentRecipe =
  | (ContentRecipeCommon & {
      type: "shaped";
      shape: string[];
      ingredients: Record<string, RecipeIngredient>;
    })
  | (ContentRecipeCommon & {
      type: "shapeless";
      ingredients: Array<RecipeIngredient & { amount?: number }>;
    })
  | (ContentRecipeCommon & {
      type: "cooking";
      station: "furnace" | "blasting" | "smoking" | "campfire";
      ingredient: RecipeIngredient;
      experience?: number;
      cookingTime?: number;
    })
  | (ContentRecipeCommon & {
      type: "stonecutting";
      ingredient: RecipeIngredient;
    });

export interface ContentValidationIssue {
  path: string;
  code: string;
  message: string;
}

export interface ContentValidationResult {
  valid: boolean;
  issues: ContentValidationIssue[];
}

/** Lightweight structural validation shared by browser and engine. Security limits are deliberate. */
export function validateContentBehavior(value: { mechanics: unknown; recipes: unknown }): ContentValidationResult {
  const issues: ContentValidationIssue[] = [];
  const issue = (path: string, code: string, message: string) => issues.push({ path, code, message });
  if (!Array.isArray(value.mechanics)) issue("mechanics", "type", "Mechanics must be an array");
  // Legacy mechanics are retired (Sprint 133): an Item's behaviour is canonical Item Extension programs.
  else if (value.mechanics.length > 0)
    issue(
      "mechanics",
      "legacy-mechanics-unsupported",
      "Legacy mechanics are no longer supported. Build the Item's behaviour as canonical Item Extension programs.",
    );
  if (!Array.isArray(value.recipes)) issue("recipes", "type", "Recipes must be an array");
  else {
    if (value.recipes.length > 32) issue("recipes", "limit", "At most 32 recipes are allowed");
    const recipeIds = new Set<string>();
    value.recipes.forEach((recipe, index) => {
      validateRecipe(recipe, `recipes.${index}`, issue);
      const id = isRecord(recipe) ? recipe.id : undefined;
      if (typeof id === "string") {
        if (recipeIds.has(id)) issue(`recipes.${index}.id`, "duplicate", "Recipe id is duplicated");
        recipeIds.add(id);
      }
    });
  }
  return { valid: issues.length === 0, issues };
}

function validateRecipe(value: unknown, path: string, issue: (path: string, code: string, message: string) => void) {
  if (!isRecord(value)) {
    issue(path, "type", "Recipe must be an object");
    return;
  }
  if (typeof value.id !== "string" || !/^[a-z0-9][a-z0-9_/-]{0,95}$/.test(value.id))
    issue(`${path}.id`, "format", "Invalid recipe id");
  if (
    value.permission !== undefined &&
    (typeof value.permission !== "string" || !RECIPE_PERMISSION_PATTERN.test(value.permission))
  )
    issue(`${path}.permission`, "format", "Invalid recipe permission");
  if (value.type === "shaped") {
    if (
      !Array.isArray(value.shape) ||
      value.shape.length < 1 ||
      value.shape.length > 3 ||
      value.shape.some((row) => typeof row !== "string" || row.length < 1 || row.length > 3)
    )
      issue(`${path}.shape`, "shape", "Shaped recipes need a 1x1 to 3x3 shape");
    else if (!hasEqualWidthRows(value.shape))
      issue(`${path}.shape`, "shape", "Shaped recipe rows must have equal width");
    if (!isRecord(value.ingredients)) issue(`${path}.ingredients`, "type", "Ingredients must be keyed by shape symbol");
    else
      Object.entries(value.ingredients).forEach(([symbol, ingredient]) => {
        if (symbol.length !== 1)
          issue(`${path}.ingredients.${symbol}`, "key", "Ingredient symbols must contain one character");
        validateIngredient(ingredient, `${path}.ingredients.${symbol}`, issue);
      });
  } else if (value.type === "shapeless") {
    if (
      !Array.isArray(value.ingredients) ||
      value.ingredients.length < 1 ||
      value.ingredients.length > SHAPELESS_GRID_SLOTS
    )
      issue(`${path}.ingredients`, "limit", "Shapeless recipes need 1 to 9 ingredients");
    else {
      value.ingredients.forEach((ingredient, index) => {
        validateIngredient(ingredient, `${path}.ingredients.${index}`, issue);
        if (isRecord(ingredient))
          boundedInteger(ingredient.amount, 1, SHAPELESS_GRID_SLOTS, `${path}.ingredients.${index}.amount`, issue);
      });
      if (expandedShapelessSlots(value.ingredients) > SHAPELESS_GRID_SLOTS)
        issue(`${path}.ingredients`, "limit", "Shapeless ingredient amounts total more than 9 grid slots");
    }
  } else if (value.type === "cooking") {
    if (!RECIPE_COOKING_STATIONS.includes(String(value.station)))
      issue(`${path}.station`, "enum", "Unsupported cooking station");
    validateIngredient(value.ingredient, `${path}.ingredient`, issue);
    boundedNumber(value.experience, 0, 1_000, `${path}.experience`, issue);
    boundedInteger(value.cookingTime, 1, 72_000, `${path}.cookingTime`, issue);
  } else if (value.type === "stonecutting") {
    validateIngredient(value.ingredient, `${path}.ingredient`, issue);
  } else issue(`${path}.type`, "enum", "Unsupported recipe type");
  boundedInteger(value.resultAmount, 1, 64, `${path}.resultAmount`, issue);
}

function validateIngredient(
  value: unknown,
  path: string,
  issue: (path: string, code: string, message: string) => void,
) {
  if (!isRecord(value) || !["material", "content", "tag"].includes(String(value.type))) {
    issue(`${path}.type`, "enum", "Unsupported recipe ingredient");
    return;
  }
  const field = value.type === "material" ? "material" : value.type === "content" ? "contentId" : "tag";
  boundedString(value[field], 1, 128, `${path}.${field}`, issue);
}

function boundedInteger(
  value: unknown,
  min: number,
  max: number,
  path: string,
  issue: (path: string, code: string, message: string) => void,
  required = false,
) {
  if (
    (required || value !== undefined) &&
    (!Number.isInteger(value) || (value as number) < min || (value as number) > max)
  )
    issue(path, "range", `Value must be an integer between ${min} and ${max}`);
}

function boundedNumber(
  value: unknown,
  min: number,
  max: number,
  path: string,
  issue: (path: string, code: string, message: string) => void,
  required = false,
) {
  if (
    (required || value !== undefined) &&
    (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
  )
    issue(path, "range", `Value must be between ${min} and ${max}`);
}

function boundedString(
  value: unknown,
  min: number,
  max: number,
  path: string,
  issue: (path: string, code: string, message: string) => void,
) {
  if (typeof value !== "string" || value.length < min || value.length > max)
    issue(path, "length", `Value must contain ${min} to ${max} characters`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
