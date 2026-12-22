import { ITEM_MECHANIC_HIT_EFFECTS, type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function HitEffectFields({
  disabled,
  active,
  selection,
}: Readonly<{
  disabled: boolean;
  active: Extract<ItemMechanicPreset, { type: "hit-effect" }>;
  selection: Pick<MechanicSelection, "t" | "update">;
}>) {
  const { t, update } = selection;

  return (
    <>
      <div>
        <p id="hit-effect-label" className="mb-2 text-xs font-medium">
          {t("form.effect")}
        </p>
        <Select
          disabled={disabled}
          value={active.effect}
          onValueChange={(effect) => {
            if (ITEM_MECHANIC_HIT_EFFECTS.includes(effect as (typeof ITEM_MECHANIC_HIT_EFFECTS)[number]))
              update({ ...active, effect: effect as (typeof ITEM_MECHANIC_HIT_EFFECTS)[number] });
          }}
        >
          <SelectTrigger aria-labelledby="hit-effect-label" className="h-10 w-full rounded-[28px] bg-surface-raised">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ITEM_MECHANIC_HIT_EFFECTS.map((effect) => (
              <SelectItem key={effect} value={effect}>
                {t(`hitEffects.${effect}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Numeric
          slider
          sliderStep={1}
          sliderMin={1}
          label={t("form.duration")}
          value={active.durationSeconds}
          min={0.05}
          max={60}
          step={0.05}
          onChange={(durationSeconds) => update({ ...active, durationSeconds })}
        />
        <Numeric
          slider
          label={t("form.effectLevel")}
          value={active.amplifier + 1}
          min={1}
          max={5}
          step={1}
          onChange={(level) => update({ ...active, amplifier: level - 1 })}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t("form.hitEffectNote")}</p>
    </>
  );
}
