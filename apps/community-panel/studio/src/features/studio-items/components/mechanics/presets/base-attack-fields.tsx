import { defaultItemMechanicPreset, defaultItemBaseAttack } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Draft } from "@/features/studio-items/components/mechanics/mechanic-types";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { Numeric } from "@/features/studio-items/components/mechanics/mechanic-fields";

export function BaseAttackFields({
  disabled,
  draft,
  material,
  selection,
}: Readonly<{
  disabled: boolean;
  draft: Draft;
  material: string;
  selection: Pick<MechanicSelection, "t" | "attackCone" | "coneAvailable" | "update">;
}>) {
  const { t, attackCone, coneAvailable, update } = selection;
  const { baseAttack, baseAttackConflict } = draft;

  return (
    <>
      <div>
        <p id="attack-type-label" className="mb-2 text-xs font-medium">
          {t("form.attackType")}
        </p>
        <Select
          disabled={disabled}
          value={attackCone ? "cone" : "single"}
          onValueChange={(type) => {
            if (type === "cone" && coneAvailable) {
              if (!draft.baseAttack && !draft.baseAttackConflict) draft.setBaseAttack(defaultItemBaseAttack());
              if (!attackCone) draft.setPresets((current) => [...current, defaultItemMechanicPreset("cone")]);
            } else if (type === "single") {
              draft.setPresets((current) => current.filter((preset) => preset.type !== "cone"));
            }
          }}
        >
          <SelectTrigger aria-labelledby="attack-type-label" className="h-10 w-full rounded-[28px] bg-surface-raised">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="single">{t("form.singleStrike")}</SelectItem>
            {coneAvailable && <SelectItem value="cone">{t("form.areaSweep")}</SelectItem>}
          </SelectContent>
        </Select>
      </div>
      {baseAttackConflict ? <p className="text-sm text-muted-foreground">{t("form.advancedKept")}</p> : null}
      {!baseAttackConflict && baseAttack ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Numeric
              slider
              label={t("form.baseDamage")}
              value={baseAttack.damageHearts}
              min={0.5}
              max={20}
              step={0.5}
              onChange={(damageHearts) => draft.setBaseAttack({ ...baseAttack, damageHearts })}
            />
            <Numeric
              slider
              label={t("form.attackSpeed")}
              value={baseAttack.attackSpeed}
              min={0.1}
              max={4}
              step={0.1}
              onChange={(attackSpeed) => draft.setBaseAttack({ ...baseAttack, attackSpeed })}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t("form.directNote")}</p>
        </>
      ) : null}
      {!baseAttackConflict && !baseAttack ? (
        <p className="text-xs text-muted-foreground">
          {t("form.inheritedFrom", { material: material.replace("minecraft:", "") })}
        </p>
      ) : null}
      {attackCone && (
        <>
          <h5 className="mt-2 text-xs font-semibold">{t("form.areaSweep")}</h5>
          <div className="grid gap-3 sm:grid-cols-2">
            <Numeric
              slider
              label={t("form.sweepRange")}
              value={attackCone.range}
              min={1}
              max={16}
              step={0.5}
              onChange={(range) => update({ ...attackCone, range })}
            />
            <Numeric
              slider
              label={t("form.sweepAngle")}
              value={attackCone.angle}
              min={1}
              max={180}
              step={1}
              onChange={(angle) => update({ ...attackCone, angle })}
            />
            <Numeric
              slider
              label={t("form.sweepTargets")}
              value={attackCone.maxTargets}
              min={1}
              max={8}
              step={1}
              onChange={(maxTargets) => update({ ...attackCone, maxTargets })}
            />
            <Numeric
              slider
              label={t("form.sweepDamage")}
              value={attackCone.damageHearts}
              min={0.5}
              max={20}
              step={0.5}
              onChange={(damageHearts) => update({ ...attackCone, damageHearts })}
            />
            <Numeric
              label={t("form.sweepCooldown")}
              value={attackCone.cooldownSeconds}
              min={0}
              max={3600}
              step={0.05}
              onChange={(cooldownSeconds) => update({ ...attackCone, cooldownSeconds })}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t("form.sweepNote")}</p>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        {t("form.removeAttack")}
        {draft.hasOtherAttributes ? t("form.otherAttributes") : ""}
      </p>
    </>
  );
}
