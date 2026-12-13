import { type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function BleedingFields({ active, selection }: {
  active: Extract<ItemMechanicPreset, { type: "bleeding" }>;
  selection: Pick<MechanicSelection, "t" | "update">;
}) {
  const { t, update } = selection;

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Numeric
          slider
          label={t("form.chance")}
          value={active.chancePercent}
          min={1}
          max={100}
          onChange={(chancePercent) =>
            update({ ...active, chancePercent })
          }
        />
        <Numeric
          slider
          label={t("form.damagePerInterval")}
          value={active.damageHearts}
          min={0.5}
          max={20}
          step={0.5}
          onChange={(damageHearts) =>
            update({ ...active, damageHearts })
          }
        />
        <Numeric
          slider
          sliderStep={1}
          sliderMin={1}
          label={t("form.interval")}
          value={active.intervalSeconds}
          min={1}
          max={60}
          step={0.05}
          onChange={(intervalSeconds) =>
            update({ ...active, intervalSeconds })
          }
        />
        <Numeric
          slider
          sliderStep={1}
          sliderMin={1}
          label={t("form.duration")}
          value={active.durationSeconds}
          min={1}
          max={60}
          step={0.05}
          onChange={(durationSeconds) =>
            update({ ...active, durationSeconds })
          }
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("form.bleedNote")}
      </p>
    </>
  );
}
