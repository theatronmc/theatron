import { ITEM_PRESENTATION_LIMITS } from "@apeyron-engineering/shared-types";
import { Label } from "@/components/ui/label";
import {
  AssetDropzone,
  MissingTextureDropzone,
  TextureAssignmentWorkspace,
} from "@/components/item-editor/item-aspetto-fields";
import type { ItemEditorState } from "@/features/studio-items/components/editor/use-item-editor-state";
import type { ItemFileImportActions } from "@/features/studio-items/components/editor/item-file-import";

type UploadFiles = Pick<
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

type ZipUploadsState = Pick<
  ItemEditorState,
  "t" | "zipImport" | "zipModelId" | "setZipModelId" | "unresolvedAssignments" | "zipFile" | "dragging"
>;

function ZipUploads({ state, files }: Readonly<{ state: ZipUploadsState; files: UploadFiles }>) {
  const { t, zipImport, zipModelId, setZipModelId, unresolvedAssignments, zipFile, dragging } = state;
  const { replaceTexture, handleDragOver, handleDragLeave, handleDrop, selectArchive } = files;
  return (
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
  );
}

type FileUploadsState = Pick<
  ItemEditorState,
  | "t"
  | "textures"
  | "model"
  | "hasModel"
  | "textureAssignments"
  | "existingTextureHashes"
  | "unresolvedAssignments"
  | "dragging"
  | "busy"
  | "canCreate"
  | "saved"
  | "setModel"
  | "setModelRemoved"
  | "setTextureAssignments"
>;

function textureFileName(
  { t, textures, textureAssignments, existingTextureHashes }: FileUploadsState,
  isEditing: boolean,
) {
  if (textureAssignments.some(({ file }) => !!file)) {
    return textureAssignments
      .map(({ file, hash }) => file?.name ?? (hash ? textures("saved") : textures("missing")))
      .join(", ");
  }
  return isEditing ? t("texturesUploaded", { count: existingTextureHashes.length }) : null;
}

function FileUploads({
  isEditing,
  state,
  files,
}: Readonly<{ isEditing: boolean; state: FileUploadsState; files: UploadFiles }>) {
  const { t, model, hasModel, textureAssignments, unresolvedAssignments, dragging, busy, canCreate, saved } = state;
  const { setModel, setModelRemoved, setTextureAssignments } = state;
  const { replaceTexture, handleDragOver, handleDragLeave, handleDrop, selectTexture, selectTextures, selectModel } =
    files;
  return (
    <>
      <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2 lg:col-span-3">
        {isEditing || !model || !unresolvedAssignments.length ? (
          <div>
            <AssetDropzone
              id="item-texture"
              title={t("texturePng")}
              accept="image/png,.png"
              fileName={textureFileName(state, isEditing)}
              detail={t("textureDetail")}
              multiple
              dragging={dragging === "texture"}
              onDragOver={(event) => handleDragOver(event, "texture")}
              onDragLeave={handleDragLeave}
              onDrop={(event) => handleDrop(event, "texture")}
              onSelect={(file) => void selectTexture(file)}
              onSelectMany={(selected) => void selectTextures(selected)}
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
  );
}

export type AppearanceUploadsState = ZipUploadsState & FileUploadsState & Pick<ItemEditorState, "controls" | "zipMode">;

export function AppearanceUploads({
  isEditing,
  state,
  files,
}: Readonly<{
  isEditing: boolean;
  state: AppearanceUploadsState;
  files: UploadFiles;
}>) {
  const { t, controls, hasModel, existingTextureHashes, zipMode } = state;
  if (controls.uploads) {
    return (
      <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-3" data-testid="official-copy-assets">
        {t(hasModel ? "officialAssetsModel" : "officialAssets", { count: existingTextureHashes.length })}
      </p>
    );
  }
  return zipMode ? (
    <ZipUploads state={state} files={files} />
  ) : (
    <FileUploads isEditing={isEditing} state={state} files={files} />
  );
}
