import { ITEM_MECHANIC_FAMILIES, itemMechanicMaximumAdditionalBlocks, type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function AreaMiningFields({ active, disabled, selection }: {
  active: Extract<ItemMechanicPreset, { type: "area-mining" }>;
  disabled: boolean;
  selection: Pick<MechanicSelection, "t" | "update" | "number">;
}) {
  const { t, update, number } = selection;

  return (
    <>
      <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Numeric
          label={t("form.radius")}
          value={active.radius}
          min={1}
          max={4}
          slider
          onChange={(radius) => update({ ...active, radius })}
        />
        <Numeric
          label={t("form.depth")}
          value={active.depth}
          min={1}
          max={3}
          slider
          onChange={(depth) => update({ ...active, depth })}
        />
        <div className="sm:col-span-2 xl:col-span-1">
          <p
            id="mechanic-family-label"
            className="mb-2 text-xs font-medium"
          >
            {t("form.blockType")}
          </p>
          <Select
            disabled={disabled}
            value={active.family}
            onValueChange={(family) => {
              if (
                ITEM_MECHANIC_FAMILIES.includes(
                  family as typeof active.family,
                )
              )
                update({
                  ...active,
                  family: family as typeof active.family,
                });
            }}
          >
            <SelectTrigger
              aria-labelledby="mechanic-family-label"
              className="h-10 w-full rounded-[28px] bg-surface-raised"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ITEM_MECHANIC_FAMILIES.map((family) => (
                <SelectItem key={family} value={family}>
                  {t(`families.${family}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {t("form.miningNote", {
          count: number(
            itemMechanicMaximumAdditionalBlocks(
              active.radius,
              active.depth,
            ),
          ),
        })}
      </p>
    </>
  );
}
