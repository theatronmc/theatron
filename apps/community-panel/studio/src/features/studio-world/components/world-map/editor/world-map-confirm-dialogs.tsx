import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";

export function WorldMapConfirmDialogs({
  pendingWorldNavigation,
  confirmWorldNavigation,
  cancelWorldNavigation,
  renderConfirm,
  setRenderConfirm,
  selectedWorld,
  dispatchRenderControl,
}: Pick<WorldMapWorkspaceProps, "pendingWorldNavigation" | "confirmWorldNavigation" | "cancelWorldNavigation"> &
  Pick<ReturnType<typeof useMapToolState>, "renderConfirm" | "setRenderConfirm"> &
  Pick<ReturnType<typeof useRenderControl>, "selectedWorld" | "dispatchRenderControl">) {
  const t = useTranslations("MapEditor");
  return (
    <>
      <ConfirmDialog
        open={pendingWorldNavigation}
        onOpenChange={(open) => {
          if (!open) cancelWorldNavigation();
        }}
        title={t("discard.title")}
        description={t("discard.description")}
        confirmLabel={t("discard.confirm")}
        onConfirm={confirmWorldNavigation}
      />
      <ConfirmDialog
        open={renderConfirm === "full"}
        onOpenChange={(open) => setRenderConfirm(open ? "full" : null)}
        title={t("renderConfirm.fullTitle", { world: selectedWorld?.displayName ?? t("renderConfirm.thisWorld") })}
        description={t("renderConfirm.fullDescription")}
        confirmLabel={t("renderConfirm.start")}
        destructive={false}
        onConfirm={() => dispatchRenderControl("map.render.full.start")}
      />
      <ConfirmDialog
        open={renderConfirm === "cancel"}
        onOpenChange={(open) => setRenderConfirm(open ? "cancel" : null)}
        title={t("renderConfirm.cancelTitle", { world: selectedWorld?.displayName ?? t("renderConfirm.thisWorld") })}
        confirmLabel={t("renderConfirm.cancel")}
        onConfirm={() => dispatchRenderControl("map.render.cancel")}
      />
    </>
  );
}
