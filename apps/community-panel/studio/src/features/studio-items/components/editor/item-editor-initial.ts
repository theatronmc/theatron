import type {
  ContentRecipe,
  ItemBaseAttack,
  ItemDraftBody,
  ItemMechanicPreset,
  ItemNameStyle,
  OfficialCopyInfo,
} from "@apeyron-engineering/shared-types";

export type ItemEditorInitial = {
  nameStyle?: ItemNameStyle;
  mechanicPresets?: ItemMechanicPreset[];
  recipes?: ContentRecipe[];
  maxStackSize?: number;
  baseAttack?: { value?: ItemBaseAttack; conflict: boolean; hasOtherAttributes: boolean };
  id: string;
  key: string;
  name: string;
  description: string;
  material: string;
  textureHash: string;
  textureHashes?: string[];
  textureAssignments?: Array<{ reference: string; textureHash: string }>;
  modelHash: string | null;
  lockVersion: number;
  archived?: boolean;
  /** Locks Appearance and Gameplay except for the name and its style. */
  officialCopy?: OfficialCopyInfo;
  droppedRecipes?: Array<{ recipeId: string; missingIngredient: string }>;
  /** Supplies Bedrock coverage for fields outside the editor. */
  savedBody?: ItemDraftBody;
};
