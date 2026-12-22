import type { ItemEditorInitial } from "@/features/studio-items/components/editor/item-editor-initial";
import type { ItemEditorState } from "@/features/studio-items/components/editor/use-item-editor-state";
import type { ItemFileImportActions } from "@/features/studio-items/components/editor/item-file-import";
import {
  AppearanceFields,
  UploadModeTabs,
  type UploadModeTabsState,
  type AppearanceFieldsState,
} from "./appearance-fields";
import { AppearancePreview, type AppearancePreviewState } from "./appearance-preview";
import { AppearanceUploads, type AppearanceUploadsState } from "./appearance-uploads";

export function AppearanceStep({
  initial,
  state,
  files,
}: Readonly<{
  initial?: ItemEditorInitial;
  state: AppearancePreviewState &
    AppearanceFieldsState &
    UploadModeTabsState &
    AppearanceUploadsState &
    Pick<ItemEditorState, "reading">;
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
}>) {
  const isEditing = !!initial;
  const { busy, canCreate, saved, model, reading, zipImport, t } = state;

  return (
    <div className="grid min-h-0 w-full content-start gap-5 rounded-[28px] bg-surface p-4 md:grid-cols-[minmax(280px,0.85fr)_minmax(0,2.5fr)] lg:p-5">
      <AppearancePreview isEditing={isEditing} state={state} />
      <fieldset
        disabled={busy || !canCreate || saved}
        className="grid min-w-0 content-start grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_10rem]"
      >
        <AppearanceFields state={state} />
        {!isEditing && <UploadModeTabs state={state} />}
        <AppearanceUploads isEditing={isEditing} state={state} files={files} />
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
