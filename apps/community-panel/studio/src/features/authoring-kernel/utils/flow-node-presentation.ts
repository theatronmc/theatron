import type { useTranslations } from "next-intl";
import type { ModuleDescriptor, ModuleType } from "@apeyron-engineering/shared-types";
import {
  inspectPresentation,
  modelSchema,
  type FieldPresentation,
  type FormPresentation,
} from "@/features/authoring-kernel/components/schema-form/model";

export interface RegionModulePresentation extends FormPresentation {
  hiddenKeys?: string[];
}

export type RegionModulesT = ReturnType<typeof useTranslations<"FlowRegionModules">>;

const field = (label: string, options?: Omit<FieldPresentation, "label">): FieldPresentation => ({ label, ...options });

const MOB_LABELS = {
  zombie: "Zombie",
  skeleton: "Skeleton",
  spider: "Spider",
  creeper: "Creeper",
  enderman: "Enderman",
  witch: "Witch",
  slime: "Slime",
  blaze: "Blaze",
  piglin: "Piglin",
} as const;
const ANIMAL_LABELS = {
  cow: "Cow",
  pig: "Pig",
  sheep: "Sheep",
  chicken: "Chicken",
  horse: "Horse",
  rabbit: "Rabbit",
  wolf: "Wolf",
  cat: "Cat",
  fox: "Fox",
  bee: "Bee",
} as const;
const EFFECT_OPTION_LABELS = {
  speed: "Speed",
  jump_boost: "Jump Boost",
  night_vision: "Night Vision",
  water_breathing: "Water Breathing",
  fire_resistance: "Fire Resistance",
  regeneration: "Regeneration",
  strength: "Strength",
  resistance: "Resistance",
  haste: "Haste",
  invisibility: "Invisibility",
} as const;

function regionModulePresentations(t: RegionModulesT): Partial<Record<ModuleType, RegionModulePresentation>> {
  const seconds = t("seconds");
  return {
    population: {
      fields: {
        count: field(t("population.count"), { warning: t("population.countWarning") }),
        activity: field(t("population.activity"), {
          enumLabels: {
            always: t("activity.always"),
            day: t("activity.day"),
            night: t("activity.night"),
            dusk_dawn: t("activity.duskDawn"),
            custom: t("activity.custom"),
          },
        }),
        activeFrom: field(t("population.from"), {
          control: "minecraft-time",
          visibleWhen: { key: "activity", equals: "custom" },
        }),
        activeTo: field(t("population.to"), {
          control: "minecraft-time",
          visibleWhen: { key: "activity", equals: "custom" },
        }),
      },
    },
    "mob-spawner": {
      fields: {
        mob: field(t("mobSpawner.mob"), { enumLabels: MOB_LABELS }),
        maxAlive: field(t("mobSpawner.maxAlive"), { warning: t("mobSpawner.maxAliveWarning") }),
        spawnIntervalSeconds: field(t("mobSpawner.interval"), { suffix: seconds, help: t("mobSpawner.intervalHelp") }),
        onlyAtNight: field(t("mobSpawner.onlyAtNight")),
        despawnOnExit: field(t("removeWhenEmpty")),
      },
    },
    "animal-population": {
      fields: {
        animal: field(t("animalPopulation.animal"), { enumLabels: ANIMAL_LABELS }),
        count: field(t("animalPopulation.count")),
        canBreed: field(t("animalPopulation.canBreed")),
        roams: field(t("animalPopulation.roams"), { help: t("animalPopulation.roamsHelp") }),
        despawnOnExit: field(t("removeWhenEmpty")),
      },
    },
    "keep-chunks-loaded": {
      hiddenKeys: ["enabled"],
      emptyState: t("keepChunksLoaded.emptyState"),
    },
    "potion-effects": {
      fields: {
        effect: field(t("potionEffects.effect"), {
          help: t("potionEffects.effectHelp"),
          enumLabels: EFFECT_OPTION_LABELS,
        }),
        amplifier: field(t("potionEffects.level"), {
          control: "number-select",
          numberLabels: { 0: "I", 1: "II", 2: "III", 3: "IV", 4: "V" },
        }),
      },
    },
    "allow-flight": {
      hiddenKeys: ["enabled"],
      emptyState: t("allowFlight.emptyState"),
    },
    "entry-requirement": {
      fields: {
        requiredRoleKeys: field(t("entryRequirement.roles"), {
          control: "role-multiselect",
          help: t("entryRequirement.rolesHelp"),
        }),
        requiresItemKey: field(t("entryRequirement.item"), {
          control: "item",
          nullableLabel: t("entryRequirement.noItem"),
        }),
      },
    },
    "item-use-restriction": {
      fields: {
        mode: field(t("itemUseRestriction.rule"), {
          enumLabels: {
            "allow-all": t("itemUseRestriction.allowAll"),
            "deny-all": t("itemUseRestriction.denyAll"),
            "allow-list": t("itemUseRestriction.allowList"),
            "deny-list": t("itemUseRestriction.denyList"),
          },
        }),
        items: field(t("itemUseRestriction.items"), {
          control: "item-list",
          visibleWhen: { key: "mode", oneOf: ["allow-list", "deny-list"] },
          help: t("itemUseRestriction.itemsHelp"),
        }),
      },
    },
    "keep-inventory": {
      hiddenKeys: ["enabled"],
      emptyState: t("keepInventory.emptyState"),
    },
    "launch-pad": {
      fields: {
        strength: field(t("launchPad.strength"), { control: "range" }),
        direction: field(t("launchPad.direction"), {
          help: t("launchPad.directionHelp"),
          enumLabels: { up: t("launchPad.up"), forward: t("launchPad.forward"), backward: t("launchPad.backward") },
        }),
      },
    },
    checkpoint: {
      fields: {
        message: field(t("checkpoint.message"), {
          placeholder: t("checkpoint.noMessagePlaceholder"),
          nullableLabel: t("checkpoint.noMessage"),
          help: t("checkpoint.messageHelp"),
        }),
      },
    },
    "wave-spawner": {
      fields: {
        mob: field(t("waveSpawner.mob"), {
          enumLabels: {
            zombie: MOB_LABELS.zombie,
            skeleton: MOB_LABELS.skeleton,
            spider: MOB_LABELS.spider,
            mixed: t("waveSpawner.mixed"),
          },
        }),
        waves: field(t("waveSpawner.waves"), { warning: t("waveSpawner.wavesWarning") }),
        perWave: field(t("waveSpawner.perWave")),
        delaySeconds: field(t("waveSpawner.delay"), { suffix: seconds, help: t("waveSpawner.delayHelp") }),
      },
    },
    "ambient-particles": {
      fields: {
        particle: field(t("ambientParticles.particle"), {
          enumLabels: {
            flame: t("particles.flame"),
            smoke: t("particles.smoke"),
            heart: t("particles.heart"),
            portal: t("particles.portal"),
            crit: t("particles.crit"),
            note: t("particles.note"),
            spell: t("particles.spell"),
            cloud: t("particles.cloud"),
          },
        }),
        density: field(t("ambientParticles.intensity"), {
          control: "number-select",
          numberLabels: {
            5: t("intensity.veryLight"),
            20: t("intensity.light"),
            40: t("intensity.medium"),
            70: t("intensity.strong"),
            100: t("intensity.veryStrong"),
          },
          help: t("ambientParticles.intensityHelp"),
        }),
      },
    },
    "ambient-sound": {
      fields: {
        sound: field(t("ambientSound.sound"), {
          help: t("ambientSound.soundHelp"),
          enumLabels: {
            cave: t("sounds.cave"),
            water: t("sounds.water"),
            fire: t("sounds.fire"),
            birds: t("sounds.birds"),
            wind: t("sounds.wind"),
            music_box: t("sounds.musicBox"),
          },
        }),
        volume: field(t("ambientSound.volume"), { control: "range", suffix: "%" }),
        intervalSeconds: field(t("ambientSound.interval"), { suffix: seconds, placeholder: "30" }),
      },
    },
  };
}

export function presentationForRegionModule(type: ModuleType, t: RegionModulesT): RegionModulePresentation {
  return regionModulePresentations(t)[type] ?? {};
}

const ACTIVITY_KEYS: Record<string, string> = {
  always: "always",
  day: "day",
  night: "night",
  dusk_dawn: "duskDawn",
  custom: "custom",
};
const DIRECTION_KEYS = ["up", "forward", "backward"] as const;
const CREATURE_LABELS: Record<string, string> = {
  ...ANIMAL_LABELS,
  ...MOB_LABELS,
};
const EFFECT_LABELS: Record<string, string> = {
  speed: "Speed",
  jump_boost: "Jump",
  night_vision: "Night Vision",
  water_breathing: "Breathing",
  fire_resistance: "Fire Resistance",
  regeneration: "Regeneration",
  strength: "Strength",
  resistance: "Resistance",
  haste: "Haste",
  invisibility: "Invisibility",
};

export type RegionModuleFactIcon =
  | "creature"
  | "people"
  | "clock"
  | "movement"
  | "gauge"
  | "effect"
  | "flight"
  | "role"
  | "item"
  | "inventory"
  | "checkpoint"
  | "waves"
  | "particles"
  | "sound"
  | "chunks";

export interface RegionModuleFact {
  icon: RegionModuleFactIcon;
  text: string;
}

/** Returns compact facts for behavior nodes, excluding the catalog hint. */
export function summarizeRegionModule(
  type: string,
  config: Record<string, unknown>,
  t: RegionModulesT,
): RegionModuleFact[] {
  const number = (key: string, fallback: number) => (typeof config[key] === "number" ? config[key] : fallback);
  const text = (key: string, fallback: string) =>
    typeof config[key] === "string" && config[key] ? String(config[key]) : fallback;
  const enabled = (key: string, fallback = false) => (typeof config[key] === "boolean" ? config[key] : fallback);
  const listSize = (key: string) => (Array.isArray(config[key]) ? config[key].length : 0);
  const intensity = (value: number) =>
    value <= 5
      ? t("intensity.veryLight")
      : value <= 20
        ? t("intensity.light")
        : value <= 40
          ? t("intensity.medium")
          : value <= 70
            ? t("intensity.strong")
            : t("intensity.veryStrong");
  const creature = (value: string, fallback: string) =>
    value === "mixed" ? t("waveSpawner.mixed") : (CREATURE_LABELS[value] ?? fallback);
  const activity = (value: string) => t(`activityFacts.${ACTIVITY_KEYS[value] ?? "always"}` as "activityFacts.always");

  switch (type) {
    case "population":
      return [
        { icon: "people", text: t("facts.npcs", { count: number("count", 8) }) },
        { icon: "clock", text: activity(text("activity", "always")) },
      ];
    case "mob-spawner":
      return [
        { icon: "creature", text: creature(text("mob", "zombie"), t("facts.creature")) },
        { icon: "people", text: t("facts.upTo", { count: number("maxAlive", 10) }) },
        {
          icon: "clock",
          text: t(enabled("onlyAtNight") ? "facts.everyAtNight" : "facts.every", {
            seconds: number("spawnIntervalSeconds", 30),
          }),
        },
      ];
    case "animal-population":
      return [
        { icon: "creature", text: creature(text("animal", "cow"), t("facts.animal")) },
        { icon: "people", text: t("facts.present", { count: number("count", 8) }) },
        {
          icon: "movement",
          text: t(
            enabled("roams", true)
              ? enabled("canBreed")
                ? "facts.roamingBreeding"
                : "facts.roaming"
              : enabled("canBreed")
                ? "facts.stillBreeding"
                : "facts.still",
          ),
        },
      ];
    case "keep-chunks-loaded":
      return [{ icon: "chunks", text: t("facts.chunksLoaded") }];
    case "potion-effects":
      return [
        { icon: "effect", text: EFFECT_LABELS[text("effect", "speed")] ?? t("facts.effect") },
        {
          icon: "gauge",
          text: t("facts.level", { level: ["I", "II", "III", "IV", "V"][number("amplifier", 0)] ?? "I" }),
        },
      ];
    case "allow-flight":
      return [{ icon: "flight", text: t("facts.flyingAllowed") }];
    case "entry-requirement": {
      const roles = listSize("requiredRoleKeys");
      const item = text("requiresItemKey", "");
      const facts: RegionModuleFact[] = [];
      if (roles) facts.push({ icon: "role", text: t("facts.roles", { count: roles }) });
      if (item) facts.push({ icon: "item", text: t("facts.itemRequired") });
      return facts.length ? facts : [{ icon: "role", text: t("facts.toSetUp") }];
    }
    case "item-use-restriction": {
      const mode = text("mode", "allow-all");
      const labels: Record<string, string> = {
        "allow-all": t("facts.allItemsAllowed"),
        "deny-all": t("facts.allItemsBlocked"),
        "allow-list": t("facts.allowed"),
        "deny-list": t("facts.blocked"),
      };
      return [
        {
          icon: "item",
          text: mode.endsWith("list") ? `${labels[mode]}: ${listSize("items")}` : (labels[mode] ?? t("facts.itemRule")),
        },
      ];
    }
    case "keep-inventory":
      return [{ icon: "inventory", text: t("facts.inventoryAndExperience") }];
    case "launch-pad": {
      const direction = text("direction", "up");
      return [
        {
          icon: "movement",
          text: t(
            `launchFacts.${(DIRECTION_KEYS as readonly string[]).includes(direction) ? direction : "up"}` as "launchFacts.up",
          ),
        },
        { icon: "gauge", text: t("facts.strength", { value: number("strength", 2) }) },
      ];
    }
    case "checkpoint":
      return [{ icon: "checkpoint", text: t("facts.onEntry") }];
    case "wave-spawner":
      return [
        { icon: "waves", text: t("facts.waves", { count: number("waves", 5) }) },
        { icon: "people", text: t("facts.perWave", { count: number("perWave", 5) }) },
        { icon: "creature", text: creature(text("mob", "mixed"), t("waveSpawner.mixed")) },
      ];
    case "ambient-particles": {
      const particle = text("particle", "flame");
      return [
        {
          icon: "particles",
          text: t.has(`particles.${particle}` as never)
            ? t(`particles.${particle}` as "particles.flame")
            : t("facts.particles"),
        },
        { icon: "gauge", text: intensity(number("density", 20)) },
      ];
    }
    case "ambient-sound": {
      const sound = text("sound", "wind");
      const soundKey = sound === "music_box" ? "musicBox" : sound;
      return [
        {
          icon: "sound",
          text: t.has(`sounds.${soundKey}` as never) ? t(`sounds.${soundKey}` as "sounds.cave") : t("facts.sound"),
        },
        { icon: "gauge", text: t("facts.volume", { value: number("volume", 50) }) },
        { icon: "clock", text: t("facts.every", { seconds: number("intervalSeconds", 30) }) },
      ];
    }
    default:
      return [{ icon: "gauge", text: t("facts.persistentSetting") }];
  }
}

/** @public */
export function visibleRegionFlowModules(descriptors: ModuleDescriptor[], t: RegionModulesT): ModuleDescriptor[] {
  const presentations = regionModulePresentations(t);
  return descriptors.filter((descriptor) => {
    if (
      descriptor.ownerKind !== "region" ||
      descriptor.behaviorKind !== "persistent" ||
      descriptor.authoringAvailability !== "available"
    )
      return false;
    const presentation = presentations[descriptor.type] ?? {};
    const fields = modelSchema(descriptor.jsonSchema, presentation).filter(
      (fieldModel) => !presentation.hiddenKeys?.includes(fieldModel.key),
    );
    return inspectPresentation(fields).length === 0;
  });
}
