import { type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function LightningFields({ active, disabled, selection }: {
  active: Extract<ItemMechanicPreset, { type: "lightning" }>;
  disabled: boolean;
  selection: Pick<MechanicSelection, "t" | "update">;
}) {
  const { t, update } = selection;

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Numeric
          slider
          label={t("form.range")}
          value={active.range}
          min={1}
          max={32}
          step={1}
          onChange={(range) => update({ ...active, range })}
        />
        <Numeric
          slider
          label={t("form.strikes")}
          value={active.strikes}
          min={1}
          max={8}
          step={1}
          onChange={(strikes) => update({ ...active, strikes })}
        />
        <Numeric
          slider
          label={t("form.spread")}
          value={active.spread}
          min={0}
          max={4}
          step={0.1}
          onChange={(spread) => update({ ...active, spread })}
        />
      </div>
      <div>
        <p
          id="mechanic-mode-label"
          className="mb-2 text-xs font-medium"
        >
          {t("form.effect")}
        </p>
        <Select
          disabled={disabled}
          value={active.mode}
          onValueChange={(mode) => {
            if (mode === "visual" || mode === "damaging")
              update({ ...active, mode });
          }}
        >
          <SelectTrigger
            aria-labelledby="mechanic-mode-label"
            className="h-10 w-full rounded-[28px] bg-surface-raised"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="visual">{t("form.visualOnly")}</SelectItem>
            <SelectItem value="damaging">
              {t("form.damagingLightning")}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("form.lightningNote")}
      </p>
    </>
  );
}
