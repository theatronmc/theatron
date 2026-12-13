import type { UpdateCustomItemInput } from "@apeyron-engineering/shared-types";

/** Restricts an Official Copy update to its editable fields and lock version. */
export function officialCopyUpdateInput(input: UpdateCustomItemInput): UpdateCustomItemInput {
  const kept: UpdateCustomItemInput = { expectedLockVersion: input.expectedLockVersion };
  if (input.name !== undefined) kept.name = input.name;
  if (input.nameStyle !== undefined) kept.nameStyle = input.nameStyle;
  if (input.recipes !== undefined) kept.recipes = input.recipes;
  if (input.recipeServerId !== undefined) kept.recipeServerId = input.recipeServerId;
  return kept;
}

export function aspettoControlState(state: { locked: boolean; busy: boolean; canCreate: boolean; saved: boolean }) {
  const editing = state.busy || !state.canCreate || state.saved;
  return {
    name: editing,
    material: editing || state.locked,
    maxStackSize: editing || state.locked,
    description: editing || state.locked,
    uploads: state.locked,
    mechanics: editing || state.locked,
  };
}
