import { type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { type MechanicsT, type NumberFormat } from "@/features/studio-items/components/mechanics/mechanic-types";

export function presetBadges(preset: ItemMechanicPreset, t: MechanicsT, number: NumberFormat) {
  const values =
    preset.type === "cone"
      ? [
          t("badges.blocks", { n: number(preset.range) }),
          t("badges.degrees", { n: number(preset.angle) }),
          t("badges.hearts", { n: number(preset.damageHearts) }),
        ]
      : preset.type === "lightning"
        ? [
            t("badges.strikes", { n: number(preset.strikes) }),
            preset.mode === "visual" ? t("badges.visualOnly") : t("badges.withDamage"),
          ]
        : preset.type === "hit-effect"
          ? [
              t(`hitEffects.${preset.effect}`),
              t("badges.seconds", { n: number(preset.durationSeconds) }),
              t("badges.level", { n: preset.amplifier + 1 }),
            ]
          : preset.type === "hit-knockback"
            ? [t("badges.strength", { n: number(preset.strength) })]
            : preset.type === "explosive-projectile"
              ? [
                  t(`projectiles.${preset.kind}`),
                  preset.explosive ? t("badges.power", { n: number(preset.power) }) : t("badges.plain"),
                  ...(preset.explosive
                    ? [preset.terrain === "none" ? t("badges.terrainUntouched") : t("badges.terrainProtected")]
                    : []),
                ]
              : preset.type === "charged-thrust"
                ? [
                    t("badges.charge", { n: number(preset.chargeSeconds) }),
                    t("badges.blocks", { n: number(preset.range) }),
                    t("badges.upToHearts", { n: number(preset.damageHearts) }),
                  ]
                : preset.type === "lifeleech"
                  ? [t("badges.hearts", { n: number(preset.hearts) })]
                  : preset.type === "bleeding"
                    ? [
                        t("badges.percent", { n: number(preset.chancePercent) }),
                        t("badges.bleedEvery", {
                          damage: number(preset.damageHearts),
                          interval: number(preset.intervalSeconds),
                        }),
                        t("badges.seconds", { n: number(preset.durationSeconds) }),
                      ]
                    : preset.type === "combo"
                      ? [
                          t("badges.hits", { n: number(preset.hits) }),
                          t("badges.within", { n: number(preset.windowSeconds) }),
                          t("badges.finalKnockback"),
                        ]
                      : preset.type === "area-mining"
                        ? [
                            t("badges.radiusDepth", { radius: number(preset.radius), depth: number(preset.depth) }),
                            t(`families.${preset.family}`),
                          ]
                        : [
                            t("badges.crops", { count: preset.crops.length }),
                            preset.replant === "inventory" ? t("badges.replants") : t("badges.harvestOnly"),
                          ];
  return [
    ...values,
    preset.cooldownSeconds ? t("badges.cooldown", { n: number(preset.cooldownSeconds) }) : t("badges.noCooldown"),
  ];
}

export function mechanicSummary(preset: ItemMechanicPreset, t: MechanicsT, number: NumberFormat): string {
  const cooldown =
    preset.cooldownSeconds === 0
      ? t("summary.noCooldown")
      : t("summary.cooldown", { n: number(preset.cooldownSeconds) });
  switch (preset.type) {
    case "cone":
      return t("summary.cone", {
        angle: number(preset.angle),
        range: number(preset.range),
        maxTargets: number(preset.maxTargets),
        damage: number(preset.damageHearts),
        cooldown,
      });
    case "hit-effect":
      return t("summary.hit-effect", {
        effect: t(`hitEffects.${preset.effect}`),
        level: number(preset.amplifier + 1),
        duration: number(preset.durationSeconds),
        cooldown,
      });
    case "hit-knockback":
      return t("summary.hit-knockback", { strength: number(preset.strength), cooldown });
    case "lightning":
      return t(preset.mode === "visual" ? "summary.lightningVisual" : "summary.lightningDamaging", {
        strikes: number(preset.strikes),
        range: number(preset.range),
        spread: number(preset.spread),
        cooldown,
      });
    case "explosive-projectile":
      return preset.explosive
        ? t(preset.terrain === "none" ? "summary.projectileExplosiveNone" : "summary.projectileExplosiveProtected", {
            kind: t(`projectiles.${preset.kind}`),
            speed: number(preset.speed),
            power: number(preset.power),
            cooldown,
          })
        : t("summary.projectilePlain", {
            kind: t(`projectiles.${preset.kind}`),
            speed: number(preset.speed),
            cooldown,
          });
    case "charged-thrust":
      return t("summary.charged-thrust", {
        dash: preset.dashSpeed
          ? t("summary.thrustDash", { speed: number(preset.dashSpeed) })
          : t("summary.thrustNoDash"),
        charge: number(preset.chargeSeconds),
        minPercent: number(preset.minimumChargePercent),
        hold: number(preset.maxHoldSeconds),
        range: number(preset.range),
        radius: number(preset.radius),
        maxTargets: number(preset.maxTargets),
        minDamage: number(preset.minimumDamageHearts),
        damage: number(preset.damageHearts),
        minKnockback: number(preset.minimumKnockback),
        knockback: number(preset.knockback),
        cooldown,
      });
    case "bleeding":
      return t("summary.bleeding", {
        chance: number(preset.chancePercent),
        damage: number(preset.damageHearts),
        interval: number(preset.intervalSeconds),
        duration: number(preset.durationSeconds),
        total: number(
          Math.floor(Math.round(preset.durationSeconds * 20) / Math.round(preset.intervalSeconds * 20)) *
            preset.damageHearts,
        ),
        cooldown,
      });
    case "combo":
      return t("summary.combo", {
        hits: number(preset.hits),
        window: number(preset.windowSeconds),
        horizontal: number(preset.horizontal),
        vertical: number(preset.vertical),
        cooldown,
      });
    case "lifeleech":
      return t("summary.lifeleech", { hearts: number(preset.hearts), cooldown });
    case "area-mining":
      return t("summary.area-mining", {
        radius: number(preset.radius),
        depth: number(preset.depth),
        family: t(`summary.families.${preset.family}`),
        extra: number((2 * preset.radius + 1) ** 2 * preset.depth - 1),
        cooldown,
      });
    case "harvest-replant":
      return t(preset.replant === "inventory" ? "summary.harvestReplant" : "summary.harvestOnly", {
        radius: number(preset.radius),
        height: number(preset.height),
        crops: preset.crops.map((crop) => t(`crops.${crop}`)).join(", "),
        cooldown,
      });
  }
}
