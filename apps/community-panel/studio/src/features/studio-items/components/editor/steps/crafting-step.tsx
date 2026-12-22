import { ItemPreview } from "@/components/item-display/item-preview";
import { ItemPreviewProvider } from "@/components/item-display/item-preview-context";
import { ItemAssetPreview } from "@/components/item-editor/item-asset-preview";
import { ItemCraftingWorkspace } from "@/components/item-editor/item-crafting-workspace";
import type { ItemEditorInitial } from "@/features/studio-items/components/editor/item-editor-initial";
import type { ItemEditorState } from "@/features/studio-items/components/editor/use-item-editor-state";

export function CraftingStep({
  initial,
  state,
}: Readonly<{
  initial?: ItemEditorInitial;
  state: Pick<
    ItemEditorState,
    | "crafting"
    | "busy"
    | "canCreate"
    | "saved"
    | "name"
    | "t"
    | "existingTextureHash"
    | "existingTextureHashes"
    | "model"
    | "modelRemoved"
    | "existingModelHash"
    | "material"
    | "previewTextureUrls"
    | "textureAssignments"
  >;
}>) {
  const isEditing = !!initial;
  const {
    crafting,
    busy,
    canCreate,
    saved,
    name,
    t,
    existingTextureHash,
    existingTextureHashes,
    model,
    modelRemoved,
    existingModelHash,
    material,
    previewTextureUrls,
    textureAssignments,
  } = state;

  return (
    <ItemCraftingWorkspace
      draft={crafting}
      disabled={busy || !canCreate || saved}
      output={{
        key: initial?.key ?? "theatron:new_item",
        label: name.trim() || t("newItem"),
        textureHash: existingTextureHash,
        textureHashes: existingTextureHashes,
        modelHash: model || modelRemoved ? null : existingModelHash,
        material,
        preview: (
          <ItemPreviewProvider>
            {!isEditing ? (
              <ItemPreview textureUrls={previewTextureUrls} model={model?.source ?? model?.model} className="size-20" />
            ) : (
              <ItemAssetPreview
                textureHash={existingTextureHash}
                textureHashes={existingTextureHashes}
                textureOverrides={textureAssignments.map(({ file }) => file)}
                modelHash={model || modelRemoved ? null : existingModelHash}
                modelValue={model?.source}
                className="size-20"
              />
            )}
          </ItemPreviewProvider>
        ),
      }}
    />
  );
}
