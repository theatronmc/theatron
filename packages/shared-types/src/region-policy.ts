export type RegionPolicyState = "inherit" | "allow" | "deny";

export type RegionPermissionRule =
  | { mode: "inherit" }
  | { mode: "everyone" }
  | { mode: "nobody" }
  | {
      mode: "roles";
      roleIds: string[];
      minimumRank?: { trackId: string; minimumRoleId: string };
    };

/** Accepted only while old drafts are being normalized. New writes use RegionPermissionRule. */
export type RegionPermissionValue = RegionPermissionRule | RegionPolicyState;

export type RegionPolicyMessage =
  { mode: "inherit" } | { mode: "silent" } | { mode: "custom"; text: string };

export type RegionEntitySet =
  { mode: "inherit" } | { mode: "custom"; entities: string[] };

export type RegionPeriodicHealth =
  | { mode: "inherit" | "disabled" }
  | {
      mode: "heal" | "damage";
      amount: number;
      intervalSeconds: number;
      threshold: number;
    };

export type RegionPeriodicHunger =
  | { mode: "inherit" | "disabled" }
  | {
      mode: "feed" | "drain";
      amount: number;
      intervalSeconds: number;
      threshold: number;
    };

export const REGION_POLICY_STATE_FIELDS = [
  "pvp",
  "build",
  "blockBreak",
  "blockPlace",
  "use",
  "interact",
  "chestAccess",
  "itemDrop",
  "itemPickup",
  "expDrops",
  "sleep",
  "ride",
  "vehiclePlace",
  "vehicleDestroy",
  "respawnAnchors",
  "fallDamage",
  "damageAnimals",
  "invincibility",
  "potionSplash",
  "mobSpawning",
  "mobDamage",
  "tnt",
  "creeperExplosion",
  "ghastFireball",
  "otherExplosion",
  "witherDamage",
  "endermanGrief",
  "fireSpread",
  "lavaFire",
  "waterFlow",
  "lavaFlow",
  "pistons",
  "lightning",
  "cropGrowth",
  "leafDecay",
  "iceForm",
  "iceMelt",
  "snowFall",
  "snowMelt",
  "entry",
  "exit",
  "enderPearl",
  "chorusTeleport",
  "exitViaTeleport",
  "healthRegen",
  "hungerDrain",
  "sendChat",
  "receiveChat",
] as const;

export type RegionPolicyStateField =
  (typeof REGION_POLICY_STATE_FIELDS)[number];

/** Existing actor-controlled Region actions; this list is not a WorldGuard flag expansion. */
export const REGION_PERMISSION_FIELDS = [
  "entry",
  "exit",
  "enderPearl",
  "chorusTeleport",
  "exitViaTeleport",
  "build",
  "blockBreak",
  "blockPlace",
  "use",
  "interact",
  "chestAccess",
  "itemDrop",
  "itemPickup",
  "sleep",
  "ride",
  "vehiclePlace",
  "vehicleDestroy",
  "respawnAnchors",
  "pvp",
  "damageAnimals",
  "potionSplash",
  "sendChat",
  "receiveChat",
] as const satisfies readonly RegionPolicyStateField[];

export type RegionPermissionField = (typeof REGION_PERMISSION_FIELDS)[number];

const REGION_PERMISSION_FIELD_SET = new Set<RegionPolicyStateField>(
  REGION_PERMISSION_FIELDS,
);

export function isRegionPermissionField(
  field: RegionPolicyStateField,
): field is RegionPermissionField {
  return REGION_PERMISSION_FIELD_SET.has(field);
}

export type RegionPolicy = {
  [Field in RegionPolicyStateField]: Field extends RegionPermissionField
    ? RegionPermissionValue
    : RegionPolicyState;
} & Record<string, unknown> & {
    gameMode: "inherit" | "survival" | "adventure" | "creative" | "spectator";
    weather: "inherit" | "clear" | "rain" | "thunder";
    denySpawn: RegionEntitySet;
    periodicHealth: RegionPeriodicHealth;
    periodicHunger: RegionPeriodicHunger;
    denyMessage: RegionPolicyMessage;
    entryDenyMessage: RegionPolicyMessage;
    exitDenyMessage: RegionPolicyMessage;
    entryTitle: RegionPolicyMessage;
    entrySubtitle: RegionPolicyMessage;
    exitTitle: RegionPolicyMessage;
    exitSubtitle: RegionPolicyMessage;
  };

const INHERITED_MESSAGE: RegionPolicyMessage = { mode: "inherit" };

export const DEFAULT_REGION_POLICY: RegionPolicy = {
  ...Object.fromEntries(
    REGION_POLICY_STATE_FIELDS.map((field) => [
      field,
      isRegionPermissionField(field) ? { mode: "inherit" } : "inherit",
    ]),
  ),
  gameMode: "inherit",
  weather: "inherit",
  denySpawn: { mode: "inherit" },
  periodicHealth: { mode: "inherit" },
  periodicHunger: { mode: "inherit" },
  denyMessage: INHERITED_MESSAGE,
  entryDenyMessage: INHERITED_MESSAGE,
  exitDenyMessage: INHERITED_MESSAGE,
  entryTitle: INHERITED_MESSAGE,
  entrySubtitle: INHERITED_MESSAGE,
  exitTitle: INHERITED_MESSAGE,
  exitSubtitle: INHERITED_MESSAGE,
} as RegionPolicy;

export function normalizeRegionPolicy(value: unknown): RegionPolicy {
  const stored =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const normalized: RegionPolicy = {
    ...DEFAULT_REGION_POLICY,
    ...stored,
  } as RegionPolicy;
  for (const field of REGION_POLICY_STATE_FIELDS) {
    const value = stored[field];
    if (isRegionPermissionField(field)) {
      normalized[field] = normalizePermissionRule(value);
      continue;
    }
    normalized[field] = normalizeState(value) as never;
  }
  for (const field of [
    "denyMessage",
    "entryDenyMessage",
    "exitDenyMessage",
    "entryTitle",
    "entrySubtitle",
    "exitTitle",
    "exitSubtitle",
  ] as const) {
    const message = stored[field];
    normalized[field] =
      typeof message === "string"
        ? message.length
          ? { mode: "custom", text: message }
          : { mode: "silent" }
        : message === null
          ? { mode: "inherit" }
          : message && typeof message === "object" && !Array.isArray(message)
            ? (message as RegionPolicyMessage)
            : { mode: "inherit" };
  }
  return normalized;
}

export function regionPolicyHasAdditionalOverrides(
  policy: RegionPolicy,
): boolean {
  return Object.entries(policy).some(([field, value]) => {
    if (["pvp", "build", "entry"].includes(field)) return false;
    if (!(field in DEFAULT_REGION_POLICY)) return true;
    if (typeof value === "string") return value !== "inherit";
    return value && typeof value === "object" && "mode" in value
      ? (value as { mode?: string }).mode !== "inherit"
      : false;
  });
}

export function regionPolicyValidationIssues(policy: RegionPolicy): string[] {
  const issues: string[] = [];
  for (const field of REGION_PERMISSION_FIELDS) {
    const rule = normalizePermissionRule(policy[field]);
    if (
      rule.mode === "roles" &&
      rule.roleIds.length === 0 &&
      !rule.minimumRank
    ) {
      issues.push(
        `${REGION_POLICY_LABELS[field] ?? field}: select at least one role.`,
      );
    }
  }
  validatePeriodic(policy.periodicHealth, 10, true, "Periodic health", issues);
  validatePeriodic(policy.periodicHunger, 20, false, "Periodic hunger", issues);
  if (
    policy.denySpawn.mode === "custom" &&
    policy.denySpawn.entities.some(
      (entity) => !/^minecraft:[a-z0-9_./-]+$/.test(entity),
    )
  ) {
    issues.push(
      "The creature selection contains an invalid identifier.",
    );
  }
  for (const message of [
    policy.denyMessage,
    policy.entryDenyMessage,
    policy.exitDenyMessage,
    policy.entryTitle,
    policy.entrySubtitle,
    policy.exitTitle,
    policy.exitSubtitle,
  ]) {
    if (message.mode === "custom" && !message.text.trim())
      issues.push(
        "A custom text cannot be empty: use Silent.",
      );
    if (message.mode === "custom" && message.text.length > 240)
      issues.push("Region texts cannot exceed 240 characters.");
  }
  return [...new Set(issues)];
}

export function regionPermissionState(
  value: RegionPermissionValue,
): RegionPolicyState {
  const rule = normalizePermissionRule(value);
  if (rule.mode === "inherit") return "inherit";
  if (rule.mode === "nobody") return "deny";
  return "allow";
}

function normalizeState(value: unknown): RegionPolicyState {
  if (value === "on" || value === "allow") return "allow";
  if (value === "off" || value === "deny") return "deny";
  return "inherit";
}

function normalizePermissionRule(value: unknown): RegionPermissionRule {
  if (typeof value === "string") {
    const state = normalizeState(value);
    return state === "allow"
      ? { mode: "everyone" }
      : state === "deny"
        ? { mode: "nobody" }
        : { mode: "inherit" };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { mode: "inherit" };
  }
  const source = value as Record<string, unknown>;
  if (
    source.mode === "inherit" ||
    source.mode === "everyone" ||
    source.mode === "nobody"
  ) {
    return { mode: source.mode };
  }
  if (source.mode !== "roles") return { mode: "inherit" };
  const roleIds = Array.isArray(source.roleIds)
    ? [
        ...new Set(
          source.roleIds.filter(
            (id): id is string => typeof id === "string" && id.length > 0,
          ),
        ),
      ].sort()
    : [];
  const rank = source.minimumRank;
  const minimumRank =
    rank &&
    typeof rank === "object" &&
    !Array.isArray(rank) &&
    typeof (rank as Record<string, unknown>).trackId === "string" &&
    typeof (rank as Record<string, unknown>).minimumRoleId === "string"
      ? {
          trackId: (rank as { trackId: string }).trackId,
          minimumRoleId: (rank as { minimumRoleId: string }).minimumRoleId,
        }
      : undefined;
  return minimumRank
    ? { mode: "roles", roleIds, minimumRank }
    : { mode: "roles", roleIds };
}

function validatePeriodic(
  effect: RegionPeriodicHealth | RegionPeriodicHunger,
  maximumThreshold: number,
  halfSteps: boolean,
  label: string,
  issues: string[],
) {
  if (effect.mode === "inherit" || effect.mode === "disabled") return;
  if (!("amount" in effect)) return;
  if (
    effect.amount <= 0 ||
    (halfSteps && effect.amount * 2 !== Math.round(effect.amount * 2)) ||
    (!halfSteps && !Number.isInteger(effect.amount))
  ) {
    issues.push(`${label}: enter a valid positive amount.`);
  }
  if (!Number.isInteger(effect.intervalSeconds) || effect.intervalSeconds <= 0)
    issues.push(
      `${label}: the interval must be a positive whole number of seconds.`,
    );
  if (
    effect.threshold < 0 ||
    effect.threshold > maximumThreshold ||
    (halfSteps && effect.threshold * 2 !== Math.round(effect.threshold * 2)) ||
    (!halfSteps && !Number.isInteger(effect.threshold))
  )
    issues.push(`${label}: the threshold is not valid.`);
}

export const REGION_POLICY_LABELS: Record<string, string> = {
  pvp: "PvP",
  build: "Building",
  blockBreak: "Block breaking",
  blockPlace: "Block placing",
  use: "Using mechanisms",
  interact: "Entity interaction",
  chestAccess: "Container access",
  itemDrop: "Item drops",
  itemPickup: "Item pickup",
  expDrops: "Experience drops",
  sleep: "Bed use",
  ride: "Mounts",
  vehiclePlace: "Vehicle placing",
  vehicleDestroy: "Vehicle destruction",
  respawnAnchors: "Respawn Anchor",
  fallDamage: "Fall damage",
  damageAnimals: "Animal damage",
  invincibility: "Invincibility",
  potionSplash: "Splash Potion",
  mobSpawning: "Mob spawning",
  denySpawn: "Mobs excluded from spawning",
  mobDamage: "Mob damage",
  tnt: "TNT explosions",
  creeperExplosion: "Creeper explosions",
  ghastFireball: "Ghast fireballs",
  otherExplosion: "Other explosions",
  witherDamage: "Wither damage",
  endermanGrief: "Enderman griefing",
  fireSpread: "Fire spread",
  lavaFire: "Fire from lava",
  waterFlow: "Water flow",
  lavaFlow: "Lava flow",
  pistons: "Piston movement",
  lightning: "Lightning",
  cropGrowth: "Crop growth",
  leafDecay: "Leaf decay",
  iceForm: "Ice formation",
  iceMelt: "Ice melting",
  snowFall: "Snow formation",
  snowMelt: "Snow melting",
  entry: "Region entry",
  exit: "Region exit",
  enderPearl: "Ender Pearl",
  chorusTeleport: "Chorus Fruit",
  exitViaTeleport: "Exit by teleport",
  gameMode: "Game mode",
  weather: "Weather",
  healthRegen: "Natural regeneration",
  hungerDrain: "Hunger drain",
  periodicHealth: "Periodic health effect",
  periodicHunger: "Periodic hunger effect",
  sendChat: "Sending messages",
  receiveChat: "Receiving messages",
  denyMessage: "Blocked action message",
  entryDenyMessage: "Entry denied message",
  exitDenyMessage: "Exit denied message",
  entryTitle: "Entry title",
  entrySubtitle: "Entry subtitle",
  exitTitle: "Exit title",
  exitSubtitle: "Exit subtitle",
};
