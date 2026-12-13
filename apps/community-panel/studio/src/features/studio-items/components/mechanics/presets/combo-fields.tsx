import { type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function ComboFields({ active, selection }: {
  active: Extract<ItemMechanicPreset, { type: "combo" }>;
  selection: Pick<MechanicSelection, "t" | "update">;
}) {
  const { t, update } = selection;

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Numeric
          slider
          label={t("form.consecutiveHits")}
          value={active.hits}
          min={2}
          max={16}
          onChange={(hits) => update({ ...active, hits })}
        />
        <Numeric
          slider
          sliderStep={1}
          sliderMin={1}
          label={t("form.maxTimeBetween")}
          value={active.windowSeconds}
          min={0.05}
          max={60}
          step={0.05}
          onChange={(windowSeconds) =>
            update({ ...active, windowSeconds })
          }
        />
        <Numeric
          slider
          label={t("form.horizontal")}
          value={active.horizontal}
          min={0}
          max={4}
          step={0.1}
          onChange={(horizontal) =>
            update({ ...active, horizontal })
          }
        />
        <Numeric
          slider
          label={t("form.vertical")}
          value={active.vertical}
          min={0}
          max={2}
          step={0.1}
          onChange={(vertical) => update({ ...active, vertical })}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("form.comboNote")}
      </p>
    </>
  );
}
