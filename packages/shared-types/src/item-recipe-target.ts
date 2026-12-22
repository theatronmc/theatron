import { isItemMaterialOn } from "./item-materials";
import type { ContentTargetRegistries } from "./content-runtime-projection";
import type { ResourcePackExactTarget, RuntimeContentRecipe } from "./resource-pack-contract";
import type { ResourcePackContractIssue } from "./resource-pack-validation";

/**
 * Recipe ingredients checked against the exact target. The plugin resolves every material and item tag in its own
 * registries and refuses the whole Item when one is missing, so publication refuses it first.
 */
export function validateRecipeTargetReferences(
  recipes: readonly RuntimeContentRecipe[],
  path: string,
  exactTarget: ResourcePackExactTarget,
  registries: ContentTargetRegistries | undefined,
  issues: ResourcePackContractIssue[],
): void {
  const isItem = targetItemMaterial(exactTarget, registries);
  const tagValues = registries?.registries["minecraft:item_tag"];
  const tags = tagValues ? new Set<string>(tagValues) : null;
  recipes.forEach((recipe, index) => {
    for (const [ingredientPath, ingredient] of ingredientEntries(recipe, `${path}.body.recipes.${index}`)) {
      if (ingredient.type === "material") {
        if (!isItem(ingredient.material)) {
          issues.push(
            issue(
              `${ingredientPath}.material`,
              "target-registry-reference",
              `Material "${ingredient.material}" is not an item on the selected target.`,
            ),
          );
        }
      } else if (ingredient.type === "tag") {
        // Fail closed: without the target's item tags the plugin's resolution cannot be predicted.
        if (!tags) {
          issues.push(
            issue(
              `${ingredientPath}.tag`,
              "target-registry-unavailable",
              "Selected target did not report minecraft:item_tag registry values.",
            ),
          );
        } else if (!tags.has(ingredient.tag)) {
          issues.push(
            issue(
              `${ingredientPath}.tag`,
              "target-registry-reference",
              `Item tag "${ingredient.tag}" is absent from the selected target registry.`,
            ),
          );
        }
      }
    }
  });
}

/**
 * Whether a material is an inventory item on the exact target: the target's own reported item materials when it reported them,
 * else the lane's generated table. Recipes and the resource-pack launch shape ask the same question.
 */
export function targetItemMaterial(
  exactTarget: ResourcePackExactTarget,
  registries: ContentTargetRegistries | undefined,
): (material: string) => boolean {
  const reported = registries?.registryConstraints?.["minecraft:material"];
  return reported
    ? (material) => Object.prototype.hasOwnProperty.call(reported, material)
    : (material) => isItemMaterialOn(exactTarget, material);
}

/** A recipe's ingredients, whichever family: the shaped grid, the shapeless list, or the one cooked or cut input. */
type RecipeShape<I> =
  | { type: "shaped"; ingredients: Record<string, I> }
  | { type: "shapeless"; ingredients: I[] }
  | { type: string; ingredient: I };

/** The vanilla materials a recipe names, authored or runtime. */
export function recipeMaterials(recipe: RecipeShape<{ type: string; material?: string }>): string[] {
  return ingredientEntries(recipe, "").flatMap(([, ingredient]) =>
    ingredient.type === "material" && ingredient.material ? [ingredient.material] : [],
  );
}

function ingredientEntries<I>(recipe: RecipeShape<I>, path: string): Array<[string, I]> {
  if (recipe.type === "shaped" && "ingredients" in recipe && !Array.isArray(recipe.ingredients)) {
    return Object.entries(recipe.ingredients).map(([symbol, ingredient]) => [
      `${path}.ingredients.${symbol}`,
      ingredient,
    ]);
  }
  if (recipe.type === "shapeless" && "ingredients" in recipe && Array.isArray(recipe.ingredients)) {
    return recipe.ingredients.map((ingredient, index) => [`${path}.ingredients.${index}`, ingredient]);
  }
  return "ingredient" in recipe ? [[`${path}.ingredient`, recipe.ingredient]] : [];
}

function issue(path: string, code: string, message: string): ResourcePackContractIssue {
  return { path, code, message };
}
