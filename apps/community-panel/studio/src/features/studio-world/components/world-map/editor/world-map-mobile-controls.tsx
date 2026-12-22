import { Minus, Plus, Scan } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { useMapCanvasInteraction } from "@/features/studio-world/components/world-map/editor/use-map-canvas-interaction";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";

export function WorldMapMobileControls({
  worldName,
  worlds,
  requestWorldSelection,
  selectedWorldKey,
  loadingWorlds,
  zoomFromCenter,
  fitWholeWorld,
}: Pick<ReturnType<typeof useMapToolState>, "worldName"> &
  Pick<ReturnType<typeof useRenderControl>, "worlds" | "requestWorldSelection"> &
  Pick<ReturnType<typeof useMapCanvasInteraction>, "zoomFromCenter" | "fitWholeWorld"> & {
    selectedWorldKey: string | null;
    loadingWorlds: boolean;
  }) {
  const t = useTranslations("MapEditor");
  return (
    <>
      <div className="fixed right-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 lg:hidden">
        <Select
          value={selectedWorldKey ?? undefined}
          onValueChange={requestWorldSelection}
          disabled={worlds.length === 0}
        >
          <SelectTrigger
            size="sm"
            aria-label={t("world")}
            className="h-11 max-w-[min(16rem,calc(100vw-7rem))] px-2 shadow-none"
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

      <div
        className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-3 z-30 flex flex-col items-center gap-2 lg:hidden"
        aria-label={t("controls")}
      >
        <Button
          type="button"
          size="icon-lg"
          variant="secondary"
          className="size-11 rounded-full"
          aria-label={t("zoomIn")}
          onClick={() => zoomFromCenter(1 / 1.5)}
        >
          <Plus className="size-5" aria-hidden />
        </Button>
        <Button
          type="button"
          size="icon-lg"
          variant="secondary"
          className="size-11 rounded-full"
          aria-label={t("zoomOut")}
          onClick={() => zoomFromCenter(1.5)}
        >
          <Minus className="size-5" aria-hidden />
        </Button>
        <Button
          type="button"
          size="icon-lg"
          variant="secondary"
          className="size-11 rounded-full"
          aria-label={t("showWhole")}
          onClick={fitWholeWorld}
        >
          <Scan className="size-5" aria-hidden />
        </Button>
      </div>
    </>
  );
}
