import {
  ITEM_MECHANIC_PROJECTILES,
  ITEM_MECHANIC_EXPLOSIVE_PROJECTILES,
  type ItemMechanicPreset,
} from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function ExplosiveProjectileFields({
  disabled,
  active,
  selection,
}: Readonly<{
  disabled: boolean;
  active: Extract<ItemMechanicPreset, { type: "explosive-projectile" }>;
  selection: Pick<MechanicSelection, "t" | "update">;
}>) {
  const { t, update } = selection;

  return (
    <>
      <div>
        <p id="projectile-mode-label" className="mb-2 text-xs font-medium">
          {t("form.mode")}
        </p>
        <Select
          disabled={disabled}
          value={active.explosive ? "explosive" : "simple"}
          onValueChange={(mode) => {
            if (mode === "simple")
              update({
                ...active,
                explosive: false,
                kind: ITEM_MECHANIC_PROJECTILES.includes(active.kind as (typeof ITEM_MECHANIC_PROJECTILES)[number])
                  ? active.kind
                  : "arrow",
              });
            if (mode === "explosive")
              update({
                ...active,
                explosive: true,
                kind: ITEM_MECHANIC_EXPLOSIVE_PROJECTILES.includes(
                  active.kind as (typeof ITEM_MECHANIC_EXPLOSIVE_PROJECTILES)[number],
                )
                  ? active.kind
                  : "fireball",
              });
          }}
        >
          <SelectTrigger
            aria-labelledby="projectile-mode-label"
            className="h-10 w-full rounded-[28px] bg-surface-raised"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="simple">{t("form.plainProjectile")}</SelectItem>
            <SelectItem value="explosive">{t("form.explosiveProjectile")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        <p id="mechanic-kind-label" className="mb-2 text-xs font-medium">
          {t("form.projectileType")}
        </p>
        <Select
          disabled={disabled}
          value={active.kind}
          onValueChange={(kind) => {
            const supported = active.explosive ? ITEM_MECHANIC_EXPLOSIVE_PROJECTILES : ITEM_MECHANIC_PROJECTILES;
            if ((supported as readonly string[]).includes(kind))
              update({ ...active, kind: kind as typeof active.kind });
          }}
        >
          <SelectTrigger aria-labelledby="mechanic-kind-label" className="h-10 w-full rounded-[28px] bg-surface-raised">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(active.explosive ? ITEM_MECHANIC_EXPLOSIVE_PROJECTILES : ITEM_MECHANIC_PROJECTILES).map((kind) => (
              <SelectItem key={kind} value={kind}>
                {t(`projectiles.${kind}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Numeric
          slider
          label={t("form.speed")}
          value={active.speed}
          min={0.05}
          max={4}
          step={0.05}
          onChange={(speed) => update({ ...active, speed })}
        />
        {active.explosive && (
          <Numeric
            slider
            label={t("form.explosionPower")}
            value={active.power}
            min={0}
            max={4}
            step={0.1}
            onChange={(power) => update({ ...active, power })}
          />
        )}
      </div>
      {active.explosive && (
        <div>
          <p id="mechanic-terrain-label" className="mb-2 text-xs font-medium">
            {t("form.terrainEffect")}
          </p>
          <Select
            disabled={disabled}
            value={active.terrain}
            onValueChange={(terrain) => {
              if (terrain === "none" || terrain === "protected") update({ ...active, terrain });
            }}
          >
            <SelectTrigger
              aria-labelledby="mechanic-terrain-label"
              className="h-10 w-full rounded-[28px] bg-surface-raised"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("form.terrainNone")}</SelectItem>
              <SelectItem value="protected">{t("form.terrainProtected")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {active.explosive ? t("form.explosiveNote") : t("form.plainNote")}
      </p>
    </>
  );
}
