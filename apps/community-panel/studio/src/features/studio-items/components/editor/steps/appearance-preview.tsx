import { Move3d, ZoomIn } from "lucide-react";
import { cn } from "@/components/ui/utils";
import { ItemPreview } from "@/components/item-display/item-preview";
import { ItemPreviewProvider } from "@/components/item-display/item-preview-context";
import { BedrockCoverageBadge } from "@/components/item-display/bedrock-coverage";
import { ItemAssetPreview } from "@/components/item-editor/item-asset-preview";
import type { ItemEditorState } from "@/features/studio-items/components/editor/use-item-editor-state";

export type AppearancePreviewState = Pick<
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
>;

export function AppearancePreview({
  isEditing,
  state,
}: Readonly<{ isEditing: boolean; state: AppearancePreviewState }>) {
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
  } = state;
  return (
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
  );
}
