/** Workspace capabilities and the bounds enforced by the engine. */
const MiB = 1024 * 1024;

interface FeatureBase {
  readonly title: string;
  readonly enforcedBy?: "code" | "terms";
  /** Changes apply on the next publish. */
  readonly frozenAtPublication?: boolean;
}

/** Counts add across sources. */
export interface QuantityFeature extends FeatureBase {
  readonly type: "quantity";
  readonly unit: string;
  readonly floor: number;
  readonly ceiling: number;
}

/** A ceiling that takes the HIGHEST value among sources. */
export interface LimitFeature extends FeatureBase {
  readonly type: "limit";
  readonly unit: string;
  readonly floor: number;
  readonly ceiling: number;
}

/** An ordered choice: later values are more permissive; the highest among sources wins. */
export interface EnumFeature extends FeatureBase {
  readonly type: "enum";
  readonly values: readonly [string, ...string[]];
}

/** On or off; `true` wins across sources. */
export interface FlagFeature extends FeatureBase {
  readonly type: "flag";
}

export type FeatureDefinition = QuantityFeature | LimitFeature | EnumFeature | FlagFeature;

function defineFeatures<const T extends Record<string, FeatureDefinition>>(features: T): T {
  return features;
}

/** The launch features and those added since. Keys are `<area>.<name>`; a key is a stable API, never renamed. */
export const FEATURES = defineFeatures({
  "servers.max": { type: "quantity", title: "Connected servers", unit: "servers", floor: 1, ceiling: 100 },
  "collaborators.max": { type: "quantity", title: "Collaborators", unit: "seats", floor: 0, ceiling: 500 },
  "resource-pack.max-bytes": {
    type: "limit",
    title: "Maximum resource pack size",
    unit: "bytes",
    floor: 8 * MiB,
    ceiling: 128 * MiB,
  },
  "flow.node-tier": { type: "enum", title: "Advanced Flow nodes", values: ["core", "advanced"] },
  "gesture.npc": { type: "flag", title: "NPC gestures" },
  // Sprint 154e: an NPC page's left-click, damaged and proximity triggers.
  "npc.advanced-triggers": { type: "flag", title: "Advanced NPC triggers" },
  "gesture.player-emotes": { type: "flag", title: "Player emotes", frozenAtPublication: true },
  "commercial-use": { type: "flag", title: "Commercial use", enforcedBy: "terms" },
});

export type FeatureKey = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

export type FeatureValue = number | string | boolean;

type ValueOf<D extends FeatureDefinition> = D extends { type: "flag" }
  ? boolean
  : D extends { type: "enum" }
    ? D["values"][number]
    : number;

/** Every feature, resolved: what the engine enforces for one tenant right now. */
export type FeatureValues = { [K in FeatureKey]: ValueOf<(typeof FEATURES)[K]> };

export function isFeatureKey(value: string): value is FeatureKey {
  return Object.prototype.hasOwnProperty.call(FEATURES, value);
}

/**
 * The least permissive value for a missing feature.
 * @returns the floor of a quantity or limit, the first value of an enum, `false` for a flag.
 */
export function featureDefault(key: FeatureKey): FeatureValue {
  const definition = FEATURES[key] as FeatureDefinition;
  switch (definition.type) {
    case "quantity":
    case "limit":
      return definition.floor;
    case "enum":
      return definition.values[0];
    case "flag":
      return false;
  }
}

export function featureDefaults(): FeatureValues {
  const values: Record<string, FeatureValue> = {};
  for (const key of FEATURE_KEYS) values[key] = featureDefault(key);
  return values as FeatureValues;
}

export class FeatureValueError extends Error {
  constructor(
    readonly key: string,
    message: string,
  ) {
    super(`${key}: ${message}`);
    this.name = "FeatureValueError";
  }
}

/**
 * Checks a stored value against the feature's type and bounds — the admin matrix, a grant's
 * override and a product payload all go through here.
 * @returns the value as the feature's type: a number, a string for an enum, or a boolean for a flag.
 */
export function validateFeatureValue(key: FeatureKey, value: unknown): FeatureValue {
  const definition = FEATURES[key] as FeatureDefinition;
  switch (definition.type) {
    case "quantity":
    case "limit": {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        throw new FeatureValueError(key, "must be an integer");
      }
      if (value < definition.floor || value > definition.ceiling) {
        throw new FeatureValueError(key, `must be between ${definition.floor} and ${definition.ceiling}`);
      }
      return value;
    }
    case "enum": {
      if (typeof value !== "string" || !definition.values.includes(value)) {
        throw new FeatureValueError(key, `must be one of ${definition.values.join(", ")}`);
      }
      return value;
    }
    case "flag": {
      if (typeof value !== "boolean") throw new FeatureValueError(key, "must be a boolean");
      return value;
    }
  }
}

/** How much more permissive `a` is than `b`: positive when `a` wins. */
export function compareFeatureValues(key: FeatureKey, a: FeatureValue, b: FeatureValue): number {
  const definition = FEATURES[key] as FeatureDefinition;
  switch (definition.type) {
    case "quantity":
    case "limit":
      return (a as number) - (b as number);
    case "enum":
      return definition.values.indexOf(a as string) - definition.values.indexOf(b as string);
    case "flag":
      return Number(a) - Number(b);
  }
}

/** The most permissive of several values — the combine rule for `limit`, `enum` and `flag`. */
export function highestFeatureValue(key: FeatureKey, values: FeatureValue[]): FeatureValue {
  const first = values.at(0);
  if (first === undefined) throw new TypeError("Reduce of empty array with no initial value");
  return values.slice(1).reduce((best, value) => (compareFeatureValues(key, value, best) > 0 ? value : best), first);
}

/** Whether `actual` is at least as permissive as `required`. */
export function featureSatisfies(key: FeatureKey, actual: FeatureValue, required: FeatureValue): boolean {
  return compareFeatureValues(key, actual, required) >= 0;
}
