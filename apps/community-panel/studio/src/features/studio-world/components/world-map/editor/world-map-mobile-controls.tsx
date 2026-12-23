import { Minus, Plus, Scan } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { useMapCanvasInteraction } from "@/features/studio-world/components/world-map/editor/use-map-canvas-interaction";

export function WorldMapMobileControls({
  zoomFromCenter,
  fitWholeWorld,
}: Readonly<Pick<ReturnType<typeof useMapCanvasInteraction>, "zoomFromCenter" | "fitWholeWorld">>) {
  const t = useTranslations("MapEditor");
  return (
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
  );
}
