import { useCallback } from "react";
import { toast } from "sonner";
import {
  regionPresetFlags,
  canonicalPolygon,
  polygonBounds,
  validatePolygon,
} from "@/features/authoring-kernel/public";
import { addZone as addZoneToMap } from "@/features/studio-world/domain/commands";
import { uid, slugify } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";

export function useRegionCompletion({
  patch,
  drawing,
  t,
  setDrawing,
  onSelection,
}: Pick<ReturnType<typeof useMapSession>, "patch"> &
  Pick<ReturnType<typeof useMapToolState>, "drawing" | "t" | "setDrawing"> &
  Pick<WorldMapWorkspaceProps, "onSelection">) {
  const mutate = patch;

  const completePolygon = useCallback(() => {
    if (!drawing) return;
    const vertices = canonicalPolygon(drawing.vertices);
    const validation = validatePolygon(vertices);
    if (!validation.ok) {
      toast.error(t(`polygon.${validation.reason}`));
      return;
    }
    const id = uid();
    const label = t(`zoneKind.${drawing.kind}`);
    const bounds = polygonBounds(vertices);
    const flags = regionPresetFlags(drawing.kind);
    const key = "region:" + slugify(`${label}-${id}`, id);
    mutate((current) =>
      addZoneToMap(current, {
        id,
        key,
        kind: drawing.kind,
        label,
        vertices,
        ...bounds,
        flags,
      }),
    );
    setDrawing(null);
    onSelection({ type: "zone", id });
    toast.info(t("toast.regionAdded"));
  }, [drawing, mutate, onSelection, t, setDrawing]);

  return {
    mutate,
    completePolygon,
  };
}
