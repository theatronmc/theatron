/**
 * Recipe rules both validation layers enforce: authoring (`content-definition`) and the signed
 * runtime contract (`resource-pack-validation`). Each layer keeps its own messages and issue codes;
 * the rules themselves live here once, so the two cannot drift apart.
 */

/** A Paper permission node: dotted segments, `*` wildcards allowed. */
export const RECIPE_PERMISSION_PATTERN = /^[a-zA-Z0-9.*_-]{1,128}$/;

export const RECIPE_COOKING_STATIONS: readonly string[] = ["furnace", "blasting", "smoking", "campfire"];

/** A shapeless recipe occupies one 3x3 grid, so ingredient multiplicity counts against nine slots. */
export const SHAPELESS_GRID_SLOTS = 9;

/** Native shaped recipes are rectangular: every row of the shape has the same width. */
export function hasEqualWidthRows(shape: readonly unknown[]): boolean {
  return new Set(shape.map((row) => String(row).length)).size <= 1;
}

/** Grid slots a shapeless ingredient list occupies once each `amount` is expanded. */
export function expandedShapelessSlots(ingredients: readonly unknown[]): number {
  return ingredients.reduce<number>((total, entry) => {
    const amount = typeof entry === "object" && entry !== null ? (entry as { amount?: unknown }).amount : undefined;
    return total + (typeof amount === "number" ? amount : 1);
  }, 0);
}
