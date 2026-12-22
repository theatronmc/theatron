import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { replaceItemMechanicPresets } from "@apeyron-engineering/shared-types";
import type { ItemNameStyle, normalizeItemModel } from "@apeyron-engineering/shared-types";
import { aspettoControlState } from "@/features/studio-items/components/official-copy-editor";
import { draftBedrockCoverage, heldVariantModelHashes } from "@/components/item-display/bedrock-coverage";
import { useAuthoringAssetJsons } from "@/features/authoring-kernel/public";
import { useAuthorization } from "@/components/auth/authorization";
import { useObjectUrls } from "@/components/item-editor/item-asset-preview";
import { useItemImportSession } from "@/features/studio-items/components/use-item-import-session";
import { useItemMechanicPresets } from "@/features/studio-items/components/mechanics/use-item-mechanic-presets";
import { useItemCraftingRecipe } from "@/components/item-editor/item-crafting-workspace";
import { type EditableTextureAssignment } from "@/components/item-editor/item-aspetto-fields";
import type { ItemEditorInitial } from "./item-editor-initial";

const CREATION_STEPS = ["appearance", "crafting", "gameplay"] as const;
type CreationStep = (typeof CREATION_STEPS)[number];
type ModelSelection = {
  file: File;
  model: NonNullable<ReturnType<typeof normalizeItemModel>>;
  source: unknown;
  references: string[];
  inactiveOverrideReferences: string[];
};

export function useItemEditorState(serverId: string, initial?: ItemEditorInitial) {
  const t = useTranslations("ItemEditor");
  const textures = useTranslations("ItemTextures");
  const isEditing = !!initial;
  const locked = !!initial?.officialCopy;
  const { isWorkspaceAdmin: canCreate } = useAuthorization();
  const mechanics = useItemMechanicPresets(serverId, initial?.id, initial?.mechanicPresets ?? [], initial?.baseAttack, {
    locked,
  });
  const [name, setName] = useState(initial?.name ?? "");
  const [nameStyle, setNameStyle] = useState<ItemNameStyle | undefined>(initial?.nameStyle);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [material, setMaterial] = useState(initial?.material ?? "minecraft:paper");
  const [maxStackSize, setMaxStackSize] = useState(initial?.maxStackSize ?? 1);
  const crafting = useItemCraftingRecipe({
    serverId,
    itemId: initial?.id,
    itemKey: initial?.key,
    initial: initial?.recipes ?? [],
    maxStackSize,
  });
  const [textureAssignments, setTextureAssignments] = useState<EditableTextureAssignment[]>(
    () =>
      initial?.textureAssignments?.map(({ reference, textureHash }) => ({ reference, hash: textureHash })) ??
      initial?.textureHashes?.map((hash, index) => ({ reference: `layer${index}`, hash })) ??
      (initial?.textureHash ? [{ reference: "layer0", hash: initial.textureHash }] : []),
  );
  const [model, setModel] = useState<ModelSelection | null>(null);
  const [modelRemoved, setModelRemoved] = useState(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [creationStep, setStep] = useState<CreationStep>("appearance");
  const [stepDirection, setStepDirection] = useState<1 | -1>(1);
  const setCreationStep = (next: CreationStep) => {
    setStepDirection(CREATION_STEPS.indexOf(next) >= CREATION_STEPS.indexOf(creationStep) ? 1 : -1);
    setStep(next);
  };
  const [creationMode, setCreationMode] = useState<"zip" | "files">("files");
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [zipModelId, setZipModelId] = useState<string | null>(null);
  const [zipOperationId, setZipOperationId] = useState(() => crypto.randomUUID());
  const [dragging, setDragging] = useState<"texture" | "model" | "archive" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const mechanicUndoAllowed = useRef(true);
  mechanicUndoAllowed.current = !saved && !saving && canCreate;
  const uploads = useRef(new Map<File, string>());
  const importedName = useRef<string | null>(null);
  const zipImport = useItemImportSession(serverId);
  const texture = textureAssignments[0]?.file ?? null;
  const textureFiles = useMemo(
    () => textureAssignments.map(({ file }) => file).filter((file): file is File => !!file),
    [textureAssignments],
  );
  const textureUrls = useObjectUrls(textureFiles);
  const previewTextureUrls = useMemo(() => {
    const urlsByFile = new Map(textureFiles.map((file, index) => [file, textureUrls[index]]));
    return Object.fromEntries(
      textureAssignments.flatMap(({ file }, index) => {
        const url = file ? urlsByFile.get(file) : undefined;
        return url ? [[`layer${index}`, url]] : [];
      }),
    );
  }, [textureAssignments, textureFiles, textureUrls]);
  const existingTextureHash = initial?.textureHash ?? null;
  const existingTextureHashes = textureAssignments.map(({ hash }) => hash ?? "");
  const existingModelHash = initial?.modelHash ?? null;
  const hasModel = !!model || (!!existingModelHash && !modelRemoved);
  const savedBody = initial?.savedBody;
  const savedModelFiles = useAuthoringAssetJsons([
    ...(model || modelRemoved || !existingModelHash ? [] : [existingModelHash]),
    ...(savedBody ? heldVariantModelHashes(savedBody) : []),
  ]);
  const liveCoverage = useMemo(
    () =>
      draftBedrockCoverage(
        {
          carrier: { material },
          presentation: savedBody?.presentation ?? {},
          dataComponents: {
            ...savedBody?.dataComponents,
            "minecraft:max_stack_size": { type: "integer", value: maxStackSize },
          },
          capabilities: savedBody?.capabilities ?? [],
          interactions: replaceItemMechanicPresets(
            initial?.key ?? "theatron:item",
            savedBody?.interactions ?? [],
            mechanics.presets,
          ),
        },
        [...(model ? [model.source] : []), ...savedModelFiles],
      ),
    [initial?.key, material, maxStackSize, mechanics.presets, model, savedBody, savedModelFiles],
  );
  const coverage = initial?.officialCopy?.bedrockCoverage ?? liveCoverage;
  const hasPreview = !!texture || isEditing;
  const base = `/workspace/servers/${serverId}/studio/items`;
  const zipMode = !isEditing && creationMode === "zip";
  const gameplayStep = creationStep === "gameplay";
  const craftingStep = creationStep === "crafting";
  const busy = reading || saving || zipImport.busy;
  const controls = aspettoControlState({ locked, busy, canCreate, saved });
  const unresolvedAssignments = textureAssignments.flatMap((assignment, index) =>
    assignment.hash || assignment.file ? [] : [{ assignment, index }],
  );

  useEffect(() => {
    if (!zipMode) return;
    const imported = zipImport.models.find(({ id }) => id === zipModelId) ?? zipImport.models[0];
    if (!imported) {
      const failure = zipImport.error ?? zipImport.sourceFailures[0]?.error;
      if (failure) setError(failure);
      return;
    }
    if (imported.id !== zipModelId) setZipModelId(imported.id);
    const filesByPath = new Map(zipImport.files.map(({ path, file }) => [path, file]));
    setName((current) => (!current.trim() || current === importedName.current ? imported.name : current));
    importedName.current = imported.name;
    setModel({
      file: imported.file,
      model: imported.normalized,
      source: imported.source,
      references: imported.textures.map(({ reference }) => reference),
      inactiveOverrideReferences: imported.inactiveOverrideReferences,
    });
    setTextureAssignments(
      imported.textures.map(({ reference, selectedPath }) => ({
        reference,
        file: selectedPath ? filesByPath.get(selectedPath) : undefined,
      })),
    );
    setModelRemoved(false);
    setError(null);
  }, [zipImport.error, zipImport.files, zipImport.models, zipImport.sourceFailures, zipMode, zipModelId]);
  const dirty =
    !saved &&
    (mechanics.dirty ||
      crafting.dirty ||
      (isEditing
        ? name !== initial.name ||
          JSON.stringify(nameStyle) !== JSON.stringify(initial.nameStyle) ||
          description !== initial.description ||
          material !== initial.material ||
          maxStackSize !== initial.maxStackSize ||
          textureAssignments.some(({ file }) => !!file) ||
          !!model ||
          modelRemoved
        : !!(
            name ||
            nameStyle ||
            description ||
            textureAssignments.length ||
            model ||
            material !== "minecraft:paper"
          )));
  const valid =
    name.trim().length >= 2 &&
    textureAssignments.length > 0 &&
    textureAssignments.every(({ hash, file }) => !!(hash || file)) &&
    canCreate &&
    !reading;

  return {
    t,
    setError,
    setReading,
    setTextureAssignments,
    model,
    textureAssignments,
    setModel,
    setModelRemoved,
    setZipFile,
    setZipModelId,
    setZipOperationId,
    zipImport,
    setDragging,
    uploads,
    saved,
    inFlight,
    valid,
    mechanics,
    crafting,
    setSaving,
    existingTextureHash,
    modelRemoved,
    existingModelHash,
    maxStackSize,
    name,
    nameStyle,
    description,
    material,
    locked,
    zipMode,
    zipModelId,
    zipOperationId,
    setSaved,
    base,
    dirty,
    busy,
    gameplayStep,
    creationStep,
    setCreationStep,
    craftingStep,
    saving,
    canCreate,
    error,
    stepDirection,
    controls,
    mechanicUndoAllowed,
    previewTextureUrls,
    existingTextureHashes,
    hasPreview,
    coverage,
    setName,
    setNameStyle,
    setMaterial,
    setMaxStackSize,
    setDescription,
    creationMode,
    setCreationMode,
    hasModel,
    unresolvedAssignments,
    zipFile,
    dragging,
    textures,
    reading,
  };
}

export type ItemEditorState = ReturnType<typeof useItemEditorState>;
