import type { UpdateCustomItemInput } from "@apeyron-engineering/shared-types";
import type { ItemEditorInitial } from "./item-editor-initial";
import type { ItemEditorState } from "./use-item-editor-state";

export type UploadOnce = (file: File) => Promise<string>;

export type SavePreflight = {
  presetInput: Awaited<ReturnType<ItemEditorState["mechanics"]["preflight"]>>;
  recipeInput: Awaited<ReturnType<ItemEditorState["crafting"]["preflight"]>>;
};

export type UploadedAssets = {
  resolvedAssignments: Array<{ reference: string; textureHash: string }>;
  textureHashes: string[];
  textureHash: string;
  modelHash: string | null;
};

export async function uploadItemAssets(state: ItemEditorState, uploadOnce: UploadOnce): Promise<UploadedAssets> {
  const { textureAssignments, existingTextureHash, model, modelRemoved, existingModelHash, t } = state;
  const resolvedAssignments = await Promise.all(
    textureAssignments.map(async ({ reference, hash, file }) => {
      const textureHash = file ? await uploadOnce(file) : hash;
      if (!textureHash) throw new Error(t("errors.uploadPng"));
      return { reference, textureHash };
    }),
  );
  const textureHashes = resolvedAssignments.map(({ textureHash }) => textureHash);
  const textureHash = textureHashes[0] ?? existingTextureHash;
  if (!textureHash) throw new Error(t("errors.uploadPng"));
  const keptModelHash = modelRemoved ? null : existingModelHash;
  const modelHash = model ? await uploadOnce(model.file) : keptModelHash;
  return { resolvedAssignments, textureHash, textureHashes, modelHash };
}

function sharedFields(state: ItemEditorState, assets: UploadedAssets) {
  return {
    name: state.name.trim(),
    description: state.description.trim(),
    material: state.material,
    textureHash: assets.textureHash,
    textureHashes: assets.textureHashes,
    textureAssignments: assets.resolvedAssignments,
  };
}

export function buildUpdateInput(
  state: ItemEditorState,
  initial: ItemEditorInitial,
  serverId: string,
  { presetInput, recipeInput }: SavePreflight,
  assets: UploadedAssets,
): UpdateCustomItemInput {
  const { modelHash } = assets;
  return {
    ...presetInput,
    ...recipeInput,
    presetServerId: serverId,
    recipeServerId: serverId,
    expectedLockVersion: initial.lockVersion,
    ...(state.maxStackSize !== initial.maxStackSize ? { maxStackSize: state.maxStackSize } : {}),
    ...sharedFields(state, assets),
    nameStyle: state.nameStyle ?? null,
    ...(modelHash === null ? { modelHash: null } : {}),
    ...(modelHash ? { modelHash } : {}),
  };
}

export function buildCreateInput(
  state: ItemEditorState,
  serverId: string,
  { presetInput, recipeInput }: SavePreflight,
  assets: UploadedAssets,
) {
  return {
    ...presetInput,
    ...recipeInput,
    serverId,
    maxStackSize: state.maxStackSize,
    nameStyle: state.nameStyle,
    ...sharedFields(state, assets),
  };
}
