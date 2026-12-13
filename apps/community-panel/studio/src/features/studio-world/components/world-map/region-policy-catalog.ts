import { DEFAULT_REGION_POLICY, NPC_ENTITY_TYPE_CATALOG, REGION_PERMISSION_FIELDS, REGION_POLICY_STATE_FIELDS, type RegionPolicy, type RegionPolicyStateField, npcEntityCategoryName, npcEntityDisplayName } from "@apeyron-engineering/shared-types";

export type StateSpec = { field: RegionPolicyStateField; help?: boolean };
export type Section = { id: string; states: StateSpec[] };

const PERMISSION_HELP: Partial<Record<RegionPolicyStateField, true>> = {
  build: true,
  interact: true,
  chestAccess: true,
  ride: true,
  potionSplash: true,
};

const PERMISSIONS: Section = {
  id: "permissions",
  states: REGION_PERMISSION_FIELDS.map((field) => ({
    field,
    help: PERMISSION_HELP[field],
  })),
};
const ACTIONS: Section = {
  id: "actions",
  states: [{ field: "expDrops" }],
};
const COMBAT: Section = {
  id: "combat",
  states: [
    { field: "fallDamage" },
    {
      field: "invincibility",
      help: true,
    },
  ],
};
const CREATURES: Section = {
  id: "creatures",
  states: [
    {
      field: "mobSpawning",
      help: true,
    },
    { field: "mobDamage" },
    {
      field: "tnt",
      help: true,
    },
    {
      field: "creeperExplosion",
      help: true,
    },
    {
      field: "ghastFireball",
      help: true,
    },
    {
      field: "otherExplosion",
      help: true,
    },
    {
      field: "witherDamage",
      help: true,
    },
    {
      field: "endermanGrief",
      help: true,
    },
  ],
};
const ENVIRONMENT: Section = {
  id: "environment",
  states: [
    { field: "fireSpread" },
    { field: "lavaFire" },
    { field: "waterFlow" },
    { field: "lavaFlow" },
    {
      field: "pistons",
      help: true,
    },
    { field: "lightning" },
    { field: "cropGrowth" },
    { field: "leafDecay" },
    { field: "iceForm" },
    { field: "iceMelt" },
    { field: "snowFall" },
    { field: "snowMelt" },
  ],
};
const STATUS: Section = {
  id: "status",
  states: [{ field: "healthRegen" }, { field: "hungerDrain" }],
};
const MESSAGES: Section = {
  id: "messages",
  states: [],
};
export const SECTIONS = [
  PERMISSIONS,
  ACTIONS,
  COMBAT,
  CREATURES,
  ENVIRONMENT,
  STATUS,
  MESSAGES,
];

export type RegionPolicyExtraField =
  | "gameMode"
  | "weather"
  | "denySpawn"
  | "periodicHealth"
  | "periodicHunger"
  | "denyMessage"
  | "entryDenyMessage"
  | "exitDenyMessage"
  | "entryTitle"
  | "entrySubtitle"
  | "exitTitle"
  | "exitSubtitle";

export const REGION_POLICY_EXTRA_HELP: Partial<
  Record<RegionPolicyExtraField, true>
> = {
  periodicHealth: true,
  periodicHunger: true,
  denyMessage: true,
};

export type RegionPolicyGroup = {
  id: string;
  fields: readonly RegionPolicyStateField[];
  extras?: readonly RegionPolicyExtraField[];
};

export const REGION_POLICY_GROUPS: Record<
  string,
  readonly RegionPolicyGroup[]
> = {
  permissions: [
    {
      id: "access",
      fields: [
        "entry",
        "exit",
        "enderPearl",
        "chorusTeleport",
        "exitViaTeleport",
      ],
    },
    {
      id: "construction",
      fields: [
        "build",
        "blockBreak",
        "blockPlace",
        "use",
        "interact",
        "chestAccess",
      ],
    },
    {
      id: "items",
      fields: [
        "itemDrop",
        "itemPickup",
        "sleep",
        "ride",
        "vehiclePlace",
        "vehicleDestroy",
        "respawnAnchors",
      ],
    },
    {
      id: "combat",
      fields: ["pvp", "damageAnimals", "potionSplash"],
    },
    {
      id: "communication",
      fields: ["sendChat", "receiveChat"],
    },
  ],
  actions: [
    {
      id: "experience",
      fields: ["expDrops"],
    },
  ],
  combat: [
    {
      id: "players",
      fields: ["invincibility"],
    },
    {
      id: "damage",
      fields: ["fallDamage"],
    },
  ],
  creatures: [
    {
      id: "mobs",
      fields: ["mobSpawning", "mobDamage"],
      extras: ["denySpawn"],
    },
    {
      id: "explosions",
      fields: [
        "tnt",
        "creeperExplosion",
        "ghastFireball",
        "otherExplosion",
        "witherDamage",
        "endermanGrief",
      ],
    },
  ],
  environment: [
    {
      id: "fluids",
      fields: ["fireSpread", "lavaFire", "waterFlow", "lavaFlow"],
    },
    {
      id: "mechanisms",
      fields: ["pistons", "lightning"],
    },
    {
      id: "nature",
      fields: [
        "cropGrowth",
        "leafDecay",
        "iceForm",
        "iceMelt",
        "snowFall",
        "snowMelt",
      ],
    },
  ],
  status: [
    {
      id: "natural",
      fields: ["healthRegen", "hungerDrain"],
    },
    {
      id: "periodic",
      fields: [],
      extras: ["periodicHealth", "periodicHunger"],
    },
    {
      id: "environment",
      fields: [],
      extras: ["gameMode", "weather"],
    },
  ],
  messages: [
    {
      id: "denial",
      fields: [],
      extras: ["denyMessage"],
    },
    {
      id: "entry",
      fields: [],
      extras: ["entryDenyMessage", "entryTitle", "entrySubtitle"],
    },
    {
      id: "exit",
      fields: [],
      extras: ["exitDenyMessage", "exitTitle", "exitSubtitle"],
    },
  ],
};

export const REGION_POLICY_ENTITY_OPTIONS = NPC_ENTITY_TYPE_CATALOG.filter(
  (descriptor) =>
    descriptor.runtime.available && descriptor.key !== "minecraft:player",
).map((descriptor) => ({
  value: descriptor.key,
  label: npcEntityDisplayName(descriptor.key),
  group: npcEntityCategoryName(descriptor),
  keywords: descriptor.aliases,
}));

export const OWNED_FIELDS: Record<string, readonly (keyof RegionPolicy)[]> = {
  permissions: PERMISSIONS.states.map((item) => item.field),
  actions: ACTIONS.states.map((item) => item.field),
  combat: COMBAT.states.map((item) => item.field),
  creatures: [...CREATURES.states.map((item) => item.field), "denySpawn"],
  environment: ENVIRONMENT.states.map((item) => item.field),
  status: [
    ...STATUS.states.map((item) => item.field),
    "gameMode",
    "weather",
    "periodicHealth",
    "periodicHunger",
  ],
  messages: [
    ...MESSAGES.states.map((item) => item.field),
    "denyMessage",
    "entryDenyMessage",
    "exitDenyMessage",
    "entryTitle",
    "entrySubtitle",
    "exitTitle",
    "exitSubtitle",
  ],
};

export function resetRegionPolicyFields(
  policy: RegionPolicy,
  fields: readonly (keyof RegionPolicy)[],
): RegionPolicy {
  const next = { ...policy };
  for (const field of fields)
    next[field] = DEFAULT_REGION_POLICY[field] as never;
  return next;
}

export function resetAllCuratedRegionPolicy(
  policy: RegionPolicy,
): RegionPolicy {
  return resetRegionPolicyFields(policy, [
    ...REGION_POLICY_STATE_FIELDS,
    "gameMode",
    "weather",
    "denySpawn",
    "periodicHealth",
    "periodicHunger",
    "denyMessage",
    "entryDenyMessage",
    "exitDenyMessage",
    "entryTitle",
    "entrySubtitle",
    "exitTitle",
    "exitSubtitle",
  ]);
}

/** Count each changed setting once, including compound permission settings. */
export function countRegionPolicyChanges(saved: RegionPolicy, edited: RegionPolicy): number {
  const keys = new Set([...Object.keys(saved), ...Object.keys(edited)]) as Set<keyof RegionPolicy>;
  let changes = 0;
  for (const key of keys) {
    if (JSON.stringify(saved[key]) !== JSON.stringify(edited[key])) changes += 1;
  }
  return changes;
}
