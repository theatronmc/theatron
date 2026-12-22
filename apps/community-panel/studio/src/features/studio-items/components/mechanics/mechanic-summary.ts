import { type ItemMechanicPreset } from "@apeyron-engineering/shared-types";
import { type MechanicsT, type NumberFormat } from "@/features/studio-items/components/mechanics/mechanic-types";

type PresetOf<K extends ItemMechanicPreset["type"]> = Extract<ItemMechanicPreset, { type: K }>;

function coneBadges(preset: PresetOf<"cone">, t: MechanicsT, number: NumberFormat) {
  return [
    t("badges.blocks", { n: number(preset.range) }),
    t("badges.degrees", { n: number(preset.angle) }),
    t("badges.hearts", { n: number(preset.damageHearts) }),
  ];
}

function lightningBadges(preset: PresetOf<"lightning">, t: MechanicsT, number: NumberFormat) {
  return [
    t("badges.strikes", { n: number(preset.strikes) }),
    preset.mode === "visual" ? t("badges.visualOnly") : t("badges.withDamage"),
  ];
}

function hitEffectBadges(preset: PresetOf<"hit-effect">, t: MechanicsT, number: NumberFormat) {
  return [
    t(`hitEffects.${preset.effect}`),
    t("badges.seconds", { n: number(preset.durationSeconds) }),
    t("badges.level", { n: preset.amplifier + 1 }),
  ];
}

function explosiveProjectileBadges(preset: PresetOf<"explosive-projectile">, t: MechanicsT, number: NumberFormat) {
  const terrain = preset.terrain === "none" ? t("badges.terrainUntouched") : t("badges.terrainProtected");
  return [
    t(`projectiles.${preset.kind}`),
    preset.explosive ? t("badges.power", { n: number(preset.power) }) : t("badges.plain"),
    ...(preset.explosive ? [terrain] : []),
  ];
}

function chargedThrustBadges(preset: PresetOf<"charged-thrust">, t: MechanicsT, number: NumberFormat) {
  return [
    t("badges.charge", { n: number(preset.chargeSeconds) }),
    t("badges.blocks", { n: number(preset.range) }),
    t("badges.upToHearts", { n: number(preset.damageHearts) }),
  ];
}

function bleedingBadges(preset: PresetOf<"bleeding">, t: MechanicsT, number: NumberFormat) {
  return [
    t("badges.percent", { n: number(preset.chancePercent) }),
    t("badges.bleedEvery", { damage: number(preset.damageHearts), interval: number(preset.intervalSeconds) }),
    t("badges.seconds", { n: number(preset.durationSeconds) }),
  ];
}

function comboBadges(preset: PresetOf<"combo">, t: MechanicsT, number: NumberFormat) {
  return [
    t("badges.hits", { n: number(preset.hits) }),
    t("badges.within", { n: number(preset.windowSeconds) }),
    t("badges.finalKnockback"),
  ];
}

function areaMiningBadges(preset: PresetOf<"area-mining">, t: MechanicsT, number: NumberFormat) {
  return [
    t("badges.radiusDepth", { radius: number(preset.radius), depth: number(preset.depth) }),
    t(`families.${preset.family}`),
  ];
}

function harvestReplantBadges(preset: PresetOf<"harvest-replant">, t: MechanicsT) {
  return [
    t("badges.crops", { count: preset.crops.length }),
    preset.replant === "inventory" ? t("badges.replants") : t("badges.harvestOnly"),
  ];
}

function typeBadges(preset: ItemMechanicPreset, t: MechanicsT, number: NumberFormat): string[] {
  switch (preset.type) {
    case "cone":
      return coneBadges(preset, t, number);
    case "lightning":
      return lightningBadges(preset, t, number);
    case "hit-effect":
      return hitEffectBadges(preset, t, number);
    case "hit-knockback":
      return [t("badges.strength", { n: number(preset.strength) })];
    case "explosive-projectile":
      return explosiveProjectileBadges(preset, t, number);
    case "charged-thrust":
      return chargedThrustBadges(preset, t, number);
    case "lifeleech":
      return [t("badges.hearts", { n: number(preset.hearts) })];
    case "bleeding":
      return bleedingBadges(preset, t, number);
    case "combo":
      return comboBadges(preset, t, number);
    case "area-mining":
      return areaMiningBadges(preset, t, number);
    case "harvest-replant":
      return harvestReplantBadges(preset, t);
  }
}

export function presetBadges(preset: ItemMechanicPreset, t: MechanicsT, number: NumberFormat) {
  return [
    ...typeBadges(preset, t, number),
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
    case "explosive-projectile": {
      const explosiveKey =
        preset.terrain === "none" ? "summary.projectileExplosiveNone" : "summary.projectileExplosiveProtected";
      return preset.explosive
        ? t(explosiveKey, {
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
    }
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
