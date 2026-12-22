import { mapWithConcurrency } from "@/features/studio-items/utils/map-with-concurrency";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { officialCopyUpdateInput } from "@/features/studio-items/components/official-copy-editor";
import { useServerSave } from "@/components/navigation/server-save-guard";
import {
  useCreateCustomItem,
  useImportCustomItems,
  useUpdateCustomItem,
} from "@/features/studio-items/api/custom-items";
import { useUploadAuthoringAsset } from "@/features/authoring-kernel/public";
import type { ItemEditorInitial } from "./item-editor-initial";
import type { ItemEditorState } from "./use-item-editor-state";

export function useItemSave(serverId: string, initial: ItemEditorInitial | undefined, state: ItemEditorState) {
  const {
    uploads,
    saved,
    inFlight,
    valid,
    mechanics,
    crafting,
    t,
    setSaving,
    setError,
    textureAssignments,
    existingTextureHash,
    model,
    modelRemoved,
    existingModelHash,
    maxStackSize,
    name,
    nameStyle,
    description,
    material,
    locked,
    zipMode,
    zipImport,
    zipModelId,
    zipOperationId,
    setSaved,
    base,
    dirty,
    busy,
    gameplayStep,
  } = state;
  const isEditing = !!initial;
  const router = useRouter();
  const create = useCreateCustomItem();
  const importItems = useImportCustomItems();
  const update = useUpdateCustomItem();
  const upload = useUploadAuthoringAsset();

  async function uploadOnce(file: File) {
    const previous = uploads.current.get(file);
    if (previous) return previous;
    const asset = await upload.mutateAsync(file);
    uploads.current.set(file, asset.hash);
    return asset.hash;
  }

  async function save(returnToCatalog = false) {
    if (saved) return;
    if (inFlight.current || !valid || !mechanics.ready || !crafting.ready) {
      throw new Error(t("errors.waitSave"));
    }
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const presetInput = await mechanics.preflight();
      const recipeInput = await crafting.preflight();
      const resolvedAssignments = await Promise.all(
        textureAssignments.map(async ({ reference, hash, file }) => ({
          reference,
          textureHash: file ? await uploadOnce(file) : hash!,
        })),
      );
      const textureHashes = resolvedAssignments.map(({ textureHash }) => textureHash);
      const textureHash = textureHashes[0] ?? existingTextureHash;
      if (!textureHash) throw new Error(t("errors.uploadPng"));
      const modelHash = model ? await uploadOnce(model.file) : modelRemoved ? null : existingModelHash;
      if (isEditing && initial) {
        const full = {
          ...presetInput,
          ...recipeInput,
          presetServerId: serverId,
          recipeServerId: serverId,
          expectedLockVersion: initial.lockVersion,
          ...(maxStackSize !== initial.maxStackSize ? { maxStackSize } : {}),
          name: name.trim(),
          nameStyle: nameStyle ?? null,
          description: description.trim(),
          material,
          textureHash,
          textureHashes,
          textureAssignments: resolvedAssignments,
          ...(modelHash === null ? { modelHash: null } : {}),
          ...(modelHash ? { modelHash } : {}),
        };
        await update.mutateAsync({ id: initial.id, input: locked ? officialCopyUpdateInput(full) : full });
      } else if (zipMode && model) {
        await mapWithConcurrency(
          zipImport.files.map(({ file }) => file),
          4,
          uploadOnce,
        );
        const importedModelId = zipModelId ?? zipImport.models[0]?.id;
        if (!importedModelId) throw new Error(t("errors.noZipModel"));
        const response = await importItems.mutateAsync({
          operationId: zipOperationId,
          sourceFiles: zipImport.files.map(({ path, file }) => ({
            path,
            assetHash: uploads.current.get(file)!,
          })),
          models: [
            {
              modelId: importedModelId,
              item: {
                ...presetInput,
                ...recipeInput,
                serverId,
                maxStackSize,
                name: name.trim(),
                nameStyle,
                description: description.trim(),
                material,
                textureHash,
                textureHashes,
                textureAssignments: resolvedAssignments,
                modelHash: modelHash!,
              },
            },
          ],
        });
        const result = response.results[0];
        if (!result || result.status === "failed") throw new Error(result?.error ?? t("errors.zipFailed"));
      } else {
        await create.mutateAsync({
          ...presetInput,
          ...recipeInput,
          serverId,
          maxStackSize,
          name: name.trim(),
          nameStyle,
          description: description.trim(),
          material,
          textureHash,
          textureHashes,
          textureAssignments: resolvedAssignments,
          ...(modelHash ? { modelHash } : {}),
        });
      }
      setSaved(true);
      toast.success(isEditing ? t("toastSaved") : t("toastCreated"));
      if (returnToCatalog && !isEditing) router.push(base);
    } catch (cause) {
      await Promise.all([mechanics.markConflict(cause), crafting.markConflict()]);
      setError(cause instanceof Error ? cause.message : isEditing ? t("errors.saveFailed") : t("errors.createFailed"));
      if (!returnToCatalog) throw cause;
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  useServerSave({
    publicationScope: "studio:items",
    dirty,
    saving: busy,
    canSave: valid && mechanics.ready && crafting.ready && (isEditing || gameplayStep),
    onSave: () => save(),
    onDiscard: () => setSaved(true),
  });
  return save;
}
