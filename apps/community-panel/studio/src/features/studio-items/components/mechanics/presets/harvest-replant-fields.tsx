import { ITEM_MECHANIC_CROPS, type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/components/ui/utils";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function HarvestReplantFields({ active, disabled, selection }: {
  active: Extract<ItemMechanicPreset, { type: "harvest-replant" }>;
  disabled: boolean;
  selection: Pick<MechanicSelection, "t" | "update">;
}) {
  const { t, update } = selection;

  return (
    <>
      <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Numeric
          label={t("form.radius")}
          value={active.radius}
          min={0}
          max={4}
          onChange={(radius) => update({ ...active, radius })}
        />
        <Numeric
          label={t("form.height")}
          value={active.height}
          min={0}
          max={4}
          onChange={(height) => update({ ...active, height })}
        />
        <div className="sm:col-span-2 xl:col-span-1">
          <p
            id="mechanic-replant-label"
            className="mb-2 text-xs font-medium"
          >
            {t("form.afterHarvest")}
          </p>
          <Select
            disabled={disabled}
            value={active.replant}
            onValueChange={(replant) => {
              if (replant === "inventory" || replant === "none")
                update({ ...active, replant });
            }}
          >
            <SelectTrigger
              aria-labelledby="mechanic-replant-label"
              className="h-10 w-full rounded-[28px] bg-surface-raised"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inventory">
                {t("form.replantInventory")}
              </SelectItem>
              <SelectItem value="none">{t("form.harvestOnly")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <fieldset>
        <legend className="mb-2 text-xs font-medium">
          {t("form.cropsLegend")}
        </legend>
        <div className="flex flex-wrap gap-2">
          {ITEM_MECHANIC_CROPS.map((crop) => (
            <label
              key={crop}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-[28px] px-3 py-2 text-xs",
                active.crops.includes(crop)
                  ? "bg-primary/10"
                  : "bg-surface-raised",
              )}
            >
              <input
                type="checkbox"
                checked={active.crops.includes(crop)}
                className="accent-primary"
                onChange={(event) =>
                  update({
                    ...active,
                    crops: event.target.checked
                      ? [...active.crops, crop]
                      : active.crops.filter(
                          (value) => value !== crop,
                        ),
                  })
                }
              />
              {t(`crops.${crop}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <p className="text-xs text-muted-foreground">
        {t("form.replantNote")}
      </p>
    </>
  );
}
