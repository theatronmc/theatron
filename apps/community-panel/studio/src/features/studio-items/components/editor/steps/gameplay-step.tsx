import { useTranslations } from "next-intl";
import { LockedGameplayPanel } from "@/features/studio-items/components/official-copy";
import { ItemMechanicWorkspace } from "@/features/studio-items/components/mechanics/mechanic-workspace";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import type { ItemEditorState } from "@/features/studio-items/components/editor/use-item-editor-state";

export function GameplayStep({
  material,
  mechanics,
  disabled,
  locked,
  canUndo,
}: Pick<ItemEditorState, "material" | "mechanics" | "locked"> & {
  disabled: boolean;
  canUndo: () => boolean;
}) {
  const t = useTranslations("ItemMechanics");
  if (locked) return <LockedGameplayPanel />;
  return (
    <SectionErrorBoundary name={t("ui.mechanics")}>
      <ItemMechanicWorkspace material={material} draft={mechanics} disabled={disabled} canUndo={canUndo} />
    </SectionErrorBoundary>
  );
}
