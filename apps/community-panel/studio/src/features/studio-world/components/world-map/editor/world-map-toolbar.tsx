import type { ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { WorkspaceHeader } from "@/components/ui/workspace-surface";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TourLayer } from "@/components/tour/guided-tour";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/components/ui/utils";
import {
  WORLD_MAP_TOOLS,
  TOOL_ICON,
  type ToolId,
} from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";

const ACTIONS_FIRST_ON_PHONES = "max-sm:[&>[data-slot=workspace-header-actions]]:row-start-1";

export function WorldMapToolbar({
  readOnly,
  tool,
  setTool,
  setDrawing,
  tour,
  link,
  worldName,
  regionCatalog,
  worlds,
  selectedWorldStatus,
  requestWorldSelection,
  selectedWorldKey,
  loadingWorlds,
  unresolvedCount,
  dirty,
  onOpenUnresolved,
  renderControlButton,
}: Pick<
  ReturnType<typeof useMapToolState>,
  "readOnly" | "tool" | "setTool" | "setDrawing" | "tour" | "link" | "worldName"
> &
  Pick<
    ReturnType<typeof useRenderControl>,
    "regionCatalog" | "worlds" | "selectedWorldStatus" | "requestWorldSelection"
  > & {
    selectedWorldKey: string | null;
    loadingWorlds: boolean;
    unresolvedCount: number;
    dirty: boolean;
    onOpenUnresolved: () => void;
    renderControlButton: ReactNode;
  }) {
  const t = useTranslations("MapEditor");
  const reassignLabel = t("toReassign", { count: unresolvedCount });
  return (
    <>
      <WorkspaceHeader
        stackBelow={readOnly ? "sm" : "xl"}
        className={cn("absolute inset-x-0 top-0 z-30", readOnly && ACTIONS_FIRST_ON_PHONES)}
        actions={
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            <Button
              size="icon-sm"
              variant="secondary"
              aria-label={t("refresh")}
              title={t("refresh")}
              disabled={link.data?.status !== "online" || regionCatalog.isFetching}
              onClick={() => void regionCatalog.forceRefresh()}
            >
              <RefreshCw className={cn("size-4", regionCatalog.isFetching && "animate-spin")} aria-hidden />
            </Button>
            {unresolvedCount > 0 && (
              <Button
                size="sm"
                variant="secondary"
                className="text-warning"
                title={reassignLabel}
                onClick={() => {
                  if (dirty) {
                    toast.info(t("toast.saveBeforeReassign"));
                    return;
                  }
                  onOpenUnresolved();
                }}
              >
                <AlertTriangle className="size-4" aria-hidden />
                <span className="max-sm:sr-only">{reassignLabel}</span>
              </Button>
            )}
            {renderControlButton}
            <Select
              value={selectedWorldKey ?? undefined}
              onValueChange={requestWorldSelection}
              disabled={worlds.length === 0}
            >
              <SelectTrigger
                aria-label={t("world")}
                className="max-w-[min(16rem,42vw)] lg:data-[size=default]:h-control-sm"
              >
                <SelectValue placeholder={loadingWorlds ? t("loadingWorlds") : t("noWorlds")} />
              </SelectTrigger>
              <SelectContent align="end">
                {worlds.map((world) => (
                  <SelectItem key={world.worldKey} value={world.worldKey}>
                    {worldName(world.worldKey, world.displayName)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      >
        {!readOnly ? (
          <div data-tour="studio-map-tools">
            <SegmentedControl
              aria-label={t("toolsLabel")}
              variant="glass"
              value={tool}
              onValueChange={(next) => {
                setTool(next);
                setDrawing(null);
              }}
              options={WORLD_MAP_TOOLS.map((spec) => {
                const Icon = TOOL_ICON[spec.tool];
                return {
                  value: spec.tool,
                  label: <span className="max-sm:sr-only">{t(`tools.${spec.tool as ToolId}.label`)}</span>,
                  icon: <Icon aria-hidden />,
                  title: t(`tools.${spec.tool as ToolId}.hint`),
                };
              })}
              itemClassName="max-sm:size-10 max-sm:justify-center max-sm:p-0"
            />
          </div>
        ) : null}
        {readOnly && selectedWorldStatus ? (
          <p className="text-sm font-medium text-foreground/90">{selectedWorldStatus}</p>
        ) : null}
      </WorkspaceHeader>
      <TourLayer tour={tour} />
    </>
  );
}
