import { type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function HitKnockbackFields({
  active,
  selection,
}: Readonly<{
  active: Extract<ItemMechanicPreset, { type: "hit-knockback" }>;
  selection: Pick<MechanicSelection, "t" | "update">;
}>) {
  const { t, update } = selection;

  return (
    <>
      <Numeric
        slider
        label={t("form.knockbackStrength")}
        value={active.strength}
        min={0.1}
        max={4}
        step={0.1}
        onChange={(strength) => update({ ...active, strength })}
      />
      <p className="text-xs text-muted-foreground">{t("form.knockbackNote")}</p>
    </>
  );
}
