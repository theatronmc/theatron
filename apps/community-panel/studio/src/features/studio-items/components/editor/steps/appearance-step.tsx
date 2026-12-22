import { Archive, Images, Move3d, ZoomIn } from "lucide-react";
import { ITEM_MATERIAL_KEYS, ITEM_PRESENTATION_LIMITS } from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/components/ui/utils";
import { minecraftItemName } from "@/config/minecraft/minecraft-items";
import { ItemNameInput } from "@/components/item-display/item-name-input";
import { ItemPreview } from "@/components/item-display/item-preview";
import { ItemPreviewProvider } from "@/components/item-display/item-preview-context";
import { BedrockCoverageBadge } from "@/components/item-display/bedrock-coverage";
import { MinecraftRegistryPicker } from "@/components/item-editor/minecraft-registry-picker";
import { ItemAssetPreview } from "@/components/item-editor/item-asset-preview";
import {
  AssetDropzone,
  MissingTextureDropzone,
  TextureAssignmentWorkspace,
} from "@/components/item-editor/item-aspetto-fields";
import type { ItemEditorInitial } from "@/features/studio-items/components/editor/item-editor-initial";
import type { ItemEditorState } from "@/features/studio-items/components/editor/use-item-editor-state";
import type { ItemFileImportActions } from "@/features/studio-items/components/editor/item-file-import";

const MATERIALS = [...ITEM_MATERIAL_KEYS];

export function AppearanceStep({
  initial,
  state,
  files,
}: {
  initial?: ItemEditorInitial;
  state: Pick<
    ItemEditorState,
    | "previewTextureUrls"
    | "model"
    | "existingTextureHash"
    | "existingTextureHashes"
    | "textureAssignments"
    | "modelRemoved"
    | "existingModelHash"
    | "hasPreview"
    | "t"
    | "coverage"
    | "busy"
    | "canCreate"
    | "saved"
    | "name"
    | "nameStyle"
    | "setName"
    | "setNameStyle"
    | "material"
    | "setMaterial"
    | "controls"
    | "maxStackSize"
    | "setMaxStackSize"
    | "description"
    | "setDescription"
    | "creationMode"
    | "setCreationMode"
    | "hasModel"
    | "zipMode"
    | "zipImport"
    | "zipModelId"
    | "setZipModelId"
    | "unresolvedAssignments"
    | "zipFile"
    | "dragging"
    | "textures"
    | "setModel"
    | "setModelRemoved"
    | "setTextureAssignments"
    | "reading"
  >;
  files: Pick<
    ItemFileImportActions,
    | "replaceTexture"
    | "handleDragOver"
    | "handleDragLeave"
    | "handleDrop"
    | "selectArchive"
    | "selectTexture"
    | "selectTextures"
    | "selectModel"
  >;
}) {
  const isEditing = !!initial;
  const {
    previewTextureUrls,
    model,
    existingTextureHash,
    existingTextureHashes,
    textureAssignments,
    modelRemoved,
    existingModelHash,
    hasPreview,
    t,
    coverage,
    busy,
    canCreate,
    saved,
    name,
    nameStyle,
    setName,
    setNameStyle,
    material,
    setMaterial,
    controls,
    maxStackSize,
    setMaxStackSize,
    description,
    setDescription,
    creationMode,
    setCreationMode,
    hasModel,
    zipMode,
    zipImport,
    zipModelId,
    setZipModelId,
    unresolvedAssignments,
    zipFile,
    dragging,
    textures,
    setModel,
    setModelRemoved,
    setTextureAssignments,
    reading,
  } = state;
  const {
    replaceTexture,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    selectArchive,
    selectTexture,
    selectTextures,
    selectModel,
  } = files;

  return (
    <div className="grid min-h-0 w-full content-start gap-5 rounded-[28px] bg-surface p-4 md:grid-cols-[minmax(280px,0.85fr)_minmax(0,2.5fr)] lg:p-5">
      <div className="flex h-full min-h-0 w-full flex-col">
        <div
          data-testid="item-preview-stage"
          className={cn(
            "relative w-full overflow-hidden rounded-md bg-surface-raised",
            isEditing ? "aspect-square self-start" : "aspect-[4/3] md:aspect-auto md:h-full md:min-h-80",
          )}
        >
          <ItemPreviewProvider>
            {!isEditing ? (
              <ItemPreview
                textureUrls={previewTextureUrls}
                model={model?.source ?? model?.model}
                interactive
                className="size-full"
              />
            ) : (
              <ItemAssetPreview
                textureHash={existingTextureHash}
                textureHashes={existingTextureHashes}
                textureOverrides={textureAssignments.map(({ file }) => file)}
                modelHash={model || modelRemoved ? null : existingModelHash}
                modelValue={model?.source}
                interactive
                className="size-full"
              />
            )}
          </ItemPreviewProvider>
          {hasPreview && (
            <div className="pointer-events-none absolute bottom-3 right-3 flex flex-col items-end gap-1.5">
              <span className="inline-flex w-20 items-center gap-1.5 rounded-full bg-background/70 px-2.5 py-1 text-[10px] font-medium text-foreground/80 shadow-sm backdrop-blur-md">
                <Move3d className="size-3 text-primary" aria-hidden />
                {t("rotate")}
              </span>
              <span className="inline-flex w-20 items-center gap-1.5 rounded-full bg-background/70 px-2.5 py-1 text-[10px] font-medium text-foreground/80 shadow-sm backdrop-blur-md">
                <ZoomIn className="size-3 text-status-warning" aria-hidden />
                {t("zoom")}
              </span>
            </div>
          )}
        </div>
        <div className="mt-3">
          <BedrockCoverageBadge coverage={coverage} />
        </div>
      </div>
      <fieldset
        disabled={busy || !canCreate || saved}
        className="grid min-w-0 content-start grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_10rem]"
      >
        <div className="space-y-2">
          <Label htmlFor="item-name">{t("name")}</Label>
          <ItemNameInput value={name} style={nameStyle} onChange={setName} onStyleChange={setNameStyle} />
        </div>
        <div className="space-y-2">
          <Label>{t("baseMinecraft")}</Label>
          <MinecraftRegistryPicker
            value={material}
            onChange={setMaterial}
            minecraftOptions={MATERIALS}
            getOptionLabel={(value) => minecraftItemName(value.replace(/^minecraft:/, ""))}
            disabled={controls.material}
            ariaLabel={t("baseMinecraft")}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="item-max-stack-size">{t("maxStack")}</Label>
          <Input
            id="item-max-stack-size"
            type="number"
            inputMode="numeric"
            min={1}
            max={64}
            step={1}
            value={maxStackSize}
            disabled={controls.maxStackSize}
            onChange={(event) => setMaxStackSize(Math.max(1, Math.min(64, Number(event.target.value) || 1)))}
            aria-describedby="item-max-stack-size-help"
            className="border-0 bg-surface-raised"
          />
          <p id="item-max-stack-size-help" className="text-xs text-muted-foreground">
            1–64
          </p>
        </div>
        <div className="space-y-2 sm:col-span-2 lg:col-span-3">
          <Label htmlFor="item-description">{t("description")}</Label>
          <Textarea
            id="item-description"
            maxLength={1000}
            value={description}
            disabled={controls.description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t("describePlaceholder")}
            className="h-16 min-h-16 resize-none rounded-md border-0 bg-surface-raised"
          />
        </div>
        {!isEditing && (
          <div className="flex items-center justify-between gap-4 sm:col-span-2 lg:col-span-3">
            <div className="hidden sm:block">
              <p className="text-sm font-medium">{t("appearanceFiles")}</p>
              <p className="text-xs text-muted-foreground">{t("chooseUpload")}</p>
            </div>
            <Tabs
              value={creationMode}
              onValueChange={(value) => setCreationMode(value as "zip" | "files")}
              className="w-full sm:max-w-md"
            >
              <TabsList aria-label={t("uploadAria")} className="w-full">
                <TabsTrigger value="zip" disabled={busy}>
                  <Archive className="size-4" />
                  {t("zip")}
                </TabsTrigger>
                <TabsTrigger value="files" disabled={busy}>
                  <Images className="size-4" />
                  {t("jsonPng")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        )}
        {controls.uploads ? (
          <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-3" data-testid="official-copy-assets">
            {t(hasModel ? "officialAssetsModel" : "officialAssets", { count: existingTextureHashes.length })}
          </p>
        ) : zipMode ? (
          <>
            {zipImport.models.length > 1 && (
              <div className="ml-auto w-full max-w-md space-y-2 sm:col-span-2 lg:col-span-3">
                <Label htmlFor="item-zip-model">{t("zipModel")}</Label>
                <select
                  id="item-zip-model"
                  value={zipModelId ?? zipImport.models[0]?.id}
                  className="h-11 w-full rounded-full bg-surface-raised px-4 text-sm"
                  onChange={(event) => setZipModelId(event.target.value)}
                >
                  {zipImport.models.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.path}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {unresolvedAssignments.length ? (
              <div className="h-full sm:col-span-2 lg:col-span-3">
                <MissingTextureDropzone
                  assignments={unresolvedAssignments}
                  onSelect={(index, file) => void replaceTexture(index, file)}
                />
              </div>
            ) : (
              <div className="h-full sm:col-span-2 lg:col-span-3">
                <AssetDropzone
                  id="item-archive"
                  title={t("zipTitle")}
                  accept="application/zip,.zip"
                  fileName={zipFile?.name ?? null}
                  detail={t("zipDetail")}
                  dragging={dragging === "archive"}
                  onDragOver={(event) => handleDragOver(event, "archive")}
                  onDragLeave={handleDragLeave}
                  onDrop={(event) => handleDrop(event, "archive")}
                  onSelect={selectArchive}
                />
              </div>
            )}
          </>
        ) : (
          <>
            <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2 lg:col-span-3">
              {isEditing || !model || !unresolvedAssignments.length ? (
                <div>
                  <AssetDropzone
                    id="item-texture"
                    title={t("texturePng")}
                    accept="image/png,.png"
                    fileName={
                      textureAssignments.some(({ file }) => !!file)
                        ? textureAssignments
                            .map(({ file, hash }) => file?.name ?? (hash ? textures("saved") : textures("missing")))
                            .join(", ")
                        : isEditing
                          ? t("texturesUploaded", { count: existingTextureHashes.length })
                          : null
                    }
                    detail={t("textureDetail")}
                    multiple

                    dragging={dragging === "texture"}
                    onDragOver={(event) => handleDragOver(event, "texture")}
                    onDragLeave={handleDragLeave}
                    onDrop={(event) => handleDrop(event, "texture")}
                    onSelect={(file) => void selectTexture(file)}
                    onSelectMany={(files) => void selectTextures(files)}
                  />
                </div>
              ) : (
                <div>
                  <MissingTextureDropzone
                    assignments={unresolvedAssignments}
                    onSelect={(index, file) => void replaceTexture(index, file)}
                  />
                </div>
              )}
              <div>
                <AssetDropzone
                  id="item-model"
                  title={t("modelTitle")}
                  accept="application/json,.json"
                  fileName={model?.file.name ?? (hasModel ? t("modelUploaded") : null)}
                  detail={t("modelDetail", { kb: ITEM_PRESENTATION_LIMITS.modelBytes / 1024 })}
                  note={t("modelNote")}
                  dragging={dragging === "model"}
                  onDragOver={(event) => handleDragOver(event, "model")}
                  onDragLeave={handleDragLeave}
                  onDrop={(event) => handleDrop(event, "model")}
                  onSelect={(file) => void selectModel(file)}
                  onRemove={
                    hasModel
                      ? () => {
                          setModel(null);
                          setModelRemoved(true);
                          setTextureAssignments((current) => current.slice(0, 1));
                        }
                      : undefined
                  }
                />
              </div>
            </div>
            {isEditing && textureAssignments.length > 0 && (
              <TextureAssignmentWorkspace
                assignments={textureAssignments}
                disabled={busy || !canCreate || saved}
                onSelect={(index, file) => void replaceTexture(index, file)}
              />
            )}
          </>
        )}
        {model?.inactiveOverrideReferences.length ? (
          <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-3">
            {t("inactiveOverrides", { list: model.inactiveOverrideReferences.join(", ") })}
          </p>
        ) : null}
        {(reading || zipImport.busy) && (
          <p role="status" className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-3">
            {zipImport.busy ? t("analyzing") : t("checking")}
          </p>
        )}
      </fieldset>
    </div>
  );
}
