/**
 * What each native force does to a placed custom block: one explicit policy per force on the profile's `physics`, shared by
 * authoring, projection and the runtime contract; the plugin repeats it (`ContentBlockPhysicsPolicy`) and checks what only the
 * target knows (whether the backing burns). Every default keeps the instance as placed except `blastResistant`, false by default
 * as in the reference and vanilla. Every other removal or native change is an opt-in, only where the backing undergoes it.
 */
export const BLOCK_PHYSICS_FIELDS = ["immovable", "fluids", "blastResistant", "flammable", "redstone"] as const;
export const BLOCK_PHYSICS_FLUIDS = ["resist", "break", "waterlog"] as const;
export const BLOCK_PHYSICS_REDSTONE = ["deny", "allow"] as const;

export interface BlockPhysicsRule {
  /** A piston destroys the backing natively rather than moving it, so `immovable: false` has a meaning. */
  pistonDestroys?: true;
  /** The `fluids` values the shape may state; `resist` is every shape's default. */
  fluids: readonly string[];
  /** The `redstone` values the shape may state; the first is its default. */
  redstone: readonly string[];
}

/** One row per shape; `BLOCK_SHAPE_RULES` (block-profile.ts) has the same keys. */
export const BLOCK_PHYSICS_RULES: Readonly<Record<string, BlockPhysicsRule>> = {
  full: { fluids: ["resist"], redstone: ["deny"] },
  string: { pistonDestroys: true, fluids: ["resist", "break"], redstone: ["deny"] },
  chorus: { pistonDestroys: true, fluids: ["resist", "break"], redstone: ["deny"] },
  stair: { fluids: ["resist", "waterlog"], redstone: ["deny"] },
  slab: { fluids: ["resist", "waterlog"], redstone: ["deny"] },
  door: { pistonDestroys: true, fluids: ["resist"], redstone: ["deny", "allow"] },
  trapdoor: { fluids: ["resist", "waterlog"], redstone: ["deny", "allow"] },
  grate: { fluids: ["resist", "waterlog"], redstone: ["deny"] },
  bulb: { fluids: ["resist"], redstone: ["allow"] },
};

type Add = (at: string, code: string, message: string) => void;

/** `physics`: omitted when authored, every member stated when published; a value the shape cannot take is `shape-physics`. */
export function validateBlockPhysics(
  shape: unknown,
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
  add: Add,
): void {
  const physics = config.physics;
  const at = `${path}.physics`;
  if (physics === undefined) {
    if (form === "published") add(at, "type", "The physics policies must be stated.");
    return;
  }
  if (!isRecord(physics)) {
    add(at, "type", "The physics policies must be an object.");
    return;
  }
  for (const field of Object.keys(physics)) {
    if (!(BLOCK_PHYSICS_FIELDS as readonly string[]).includes(field))
      add(`${at}.${field}`, "unsupported", `Physics has no "${field}" policy.`);
  }
  const rule = typeof shape === "string" ? BLOCK_PHYSICS_RULES[shape] : undefined;
  const stated = (field: string) => {
    if (physics[field] !== undefined) return true;
    if (form === "published") add(`${at}.${field}`, "type", `The "${field}" policy must be stated.`);
    return false;
  };
  for (const field of ["immovable", "blastResistant", "flammable"] as const) {
    if (stated(field) && typeof physics[field] !== "boolean")
      add(`${at}.${field}`, "type", `"${field}" must be an explicit boolean.`);
  }
  if (physics.immovable === false && rule && !rule.pistonDestroys) {
    add(
      `${at}.immovable`,
      "shape-physics",
      `A piston moves a ${String(shape)} block, and its identity cannot move with it: it stays immovable.`,
    );
  }
  if (stated("fluids")) {
    if (!(BLOCK_PHYSICS_FLUIDS as readonly unknown[]).includes(physics.fluids))
      add(`${at}.fluids`, "enum", "Fluids must resist, break or waterlog.");
    else if (rule && !rule.fluids.includes(physics.fluids as string)) {
      add(
        `${at}.fluids`,
        "shape-physics",
        `A ${String(shape)} block cannot ${String(physics.fluids)}: allowed ${rule.fluids.join(" or ")}.`,
      );
    }
  }
  if (stated("redstone")) {
    if (!(BLOCK_PHYSICS_REDSTONE as readonly unknown[]).includes(physics.redstone))
      add(`${at}.redstone`, "enum", "Redstone must be deny or allow.");
    else if (rule && !rule.redstone.includes(physics.redstone as string)) {
      add(
        `${at}.redstone`,
        "shape-physics",
        shape === "bulb"
          ? "A bulb keeps its native redstone: 1.21.4 raises no event a denial could hold."
          : `A ${String(shape)} block has no native redstone change to allow.`,
      );
    }
  }
}

/** The published `physics` of a valid authored profile, every default spelled out for its shape. */
export function normalizeBlockPhysics(config: Record<string, unknown>): Record<string, unknown> {
  const physics = isRecord(config.physics) ? config.physics : {};
  const rule = BLOCK_PHYSICS_RULES[String(config.shape)];
  return {
    immovable: physics.immovable ?? true,
    fluids: physics.fluids ?? "resist",
    blastResistant: physics.blastResistant ?? false,
    flammable: physics.flammable ?? false,
    redstone: physics.redstone ?? rule?.redstone[0] ?? "deny",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
