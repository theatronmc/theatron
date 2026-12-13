import { type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function LifeleechFields({ active, selection }: {
  active: Extract<ItemMechanicPreset, { type: "lifeleech" }>;
  selection: Pick<MechanicSelection, "t" | "update">;
}) {
  const { t, update } = selection;

  return (
    <>
      <Numeric
        label={t("form.maxRecovery")}
        value={active.hearts}
        min={0.5}
        max={20}
        step={0.5}
        slider
        onChange={(hearts) => update({ ...active, hearts })}
      />
      <p className="text-xs text-muted-foreground">
        {t("form.leechNote")}
      </p>
    </>
  );
}
