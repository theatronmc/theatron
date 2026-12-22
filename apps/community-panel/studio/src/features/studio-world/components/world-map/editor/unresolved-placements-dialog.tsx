import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";

export function UnresolvedPlacementsDialog({
  open,
  onOpenChange,
  reassignmentTargets,
  setReassignmentTargets,
  selectedWorldKey,
  worlds,
  canControlRendering,
  unresolvedPlacements,
  engineSaving,
  reassignPlacement,
}: Pick<ReturnType<typeof useMapToolState>, "reassignmentTargets" | "setReassignmentTargets"> &
  Pick<ReturnType<typeof useRenderControl>, "worlds" | "canControlRendering"> &
  Pick<ReturnType<typeof useMapSession>, "unresolvedPlacements" | "engineSaving" | "reassignPlacement"> & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    selectedWorldKey: string | null;
  }) {
  const t = useTranslations("MapEditor");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("unresolved.title")}</DialogTitle>
          <DialogDescription>{t("unresolved.description")}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] space-y-2 overflow-y-auto">
          {unresolvedPlacements.map((placement) => {
            const target = reassignmentTargets[placement.id] ?? selectedWorldKey ?? worlds[0]?.worldKey ?? "";
            return (
              <div
                key={placement.id}
                className="flex flex-wrap items-center gap-2 border-b border-border py-3 last:border-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{placement.label}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {placement.worldKey ?? t("unresolved.noWorld")}
                  </p>
                </div>
                <Select
                  value={target || undefined}
                  onValueChange={(value) =>
                    setReassignmentTargets((current) => ({
                      ...current,
                      [placement.id]: value,
                    }))
                  }
                  disabled={!canControlRendering || worlds.length === 0}
                >
                  <SelectTrigger size="sm" className="w-44">
                    <SelectValue placeholder={t("unresolved.choose")} />
                  </SelectTrigger>
                  <SelectContent>
                    {worlds.map((world) => (
                      <SelectItem key={world.worldKey} value={world.worldKey}>
                        {world.displayName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {canControlRendering && (
                  <Button
                    size="sm"
                    disabled={!target || engineSaving}
                    onClick={() =>
                      void reassignPlacement(placement.id, target)
                        .then(() => toast.success(t("unresolved.reassigned")))
                        .catch(() => toast.error(t("unresolved.reassignFailed")))
                    }
                  >
                    {t("unresolved.reassign")}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
