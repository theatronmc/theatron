import type { ContentPropertyValue, NamespacedKey, PropertyValueKind } from "./content-definition-v2";
import { NPC_ENTITY_TYPE_CATALOG, npcEntityTypeDescriptor } from "./npc-entity-types";
import type { NpcEntityTypeDescriptor } from "./npc-entity-types";
import { MOJANG_USERNAME_PATTERN, PRESET_SKIN_KEY_PATTERN } from "./npc-skin-source";
import { NPC_APPEARANCE_SCALE_PROPERTY, parseNpcScale } from "./npc-scale";

/** Portable, capability-composed NPC contract (ADR-0058 / sprint 28). */
export const NPC_SCHEMA_VERSION_V2 = 2 as const;

export type NpcPropertySupport =
  "editable" | "derived" | "read-only" | "requires-capability" | "unsupported-with-reason";

export type NpcRuntimeCost = "constant" | "event" | "spatial-index" | "bounded-periodic";

export interface NpcCapabilityDescriptor {
  key: NamespacedKey;
  label: string;
  section: string;
  group: string;
  valueKind: PropertyValueKind;
  support: NpcPropertySupport;
  sourceCapability: NamespacedKey;
  runtimeCost: NpcRuntimeCost;
  description?: string;
  reason?: string;
  entityTypes?: NamespacedKey[];
  sinceMinecraft?: string;
  constraints?: Record<string, string | number | boolean>;
}

export interface NpcTraitBinding {
  id: NamespacedKey;
  version: number;
  config: Record<string, unknown>;
}

export interface NpcLifecycle {
  mode: "persistent" | "temporary" | "unspawned" | "per-viewer";
  ttlSeconds?: number;
  respawn: { enabled: boolean; delaySeconds: number };
}

export interface NpcDefinitionV2 {
  schemaVersion: typeof NPC_SCHEMA_VERSION_V2;
  id: NamespacedKey;
  name: string;
  entityType: NamespacedKey;
  lifecycle: NpcLifecycle;
  properties: Record<NamespacedKey, ContentPropertyValue>;
  traits: NpcTraitBinding[];
  tags?: NamespacedKey[];
  /** Preservation boundary for namespaced values unknown to this build. */
  extensions?: Record<NamespacedKey, unknown>;
}

export interface NpcCapabilityCatalog {
  schemaVersion: 1;
  minecraftVersion: string;
  provider: string;
  providerVersion: string;
  hash: string;
  generatedAt: string;
  entityTypeCatalogVersion: string;
  entityTypeCatalogHash: string;
  entityTypeDescriptors: NpcEntityTypeDescriptor[];
  entityTypes: NamespacedKey[];
  properties: NpcCapabilityDescriptor[];
  registries: Record<NamespacedKey, NamespacedKey[]>;
  capabilities: Array<{ id: NamespacedKey; version: number; available: boolean; reason?: string }>;
}

export interface ServerNpcCapabilityResponse {
  source: "server" | "pinned";
  targetMinecraftVersion: string | null;
  catalog: NpcCapabilityCatalog;
}

export interface NpcValidationIssue {
  path: string;
  code: string;
  message: string;
}

type Entry = readonly [
  id: string,
  label: string,
  valueKind: PropertyValueKind,
  support?: NpcPropertySupport,
  sourceCapability?: NamespacedKey,
  reason?: string,
  entityTypes?: NamespacedKey[],
];

const NPC: NamespacedKey = "theatron:npc";
const PAPER: NamespacedKey = "theatron:npc.paper";
const PACKET: NamespacedKey = "theatron:npc.presentation.per-viewer";
const COMBAT: NamespacedKey = "theatron:npc.combat.advanced";
const WORLD: NamespacedKey = "theatron:npc.world-action";
const TRAIT: NamespacedKey = "theatron:npc.trait";
const INTEGRATION: NamespacedKey = "theatron:npc.integration";

function descriptors(section: string, group: string, entries: readonly Entry[]): NpcCapabilityDescriptor[] {
  return entries.map(
    ([id, label, valueKind, support = "requires-capability", sourceCapability = NPC, reason, entityTypes]) => ({
      key: `theatron:npc.${id}` as NamespacedKey,
      label,
      section,
      group,
      valueKind,
      support,
      sourceCapability,
      runtimeCost: section === "Interactions" ? "event" : section === "Visibility" ? "spatial-index" : "constant",
      ...(reason ? { reason } : {}),
      ...(entityTypes ? { entityTypes } : {}),
    }),
  );
}

const LIFECYCLE = descriptors("Lifecycle", "Creation and identity", [
  ["identity.entity-type", "Entity type", "namespaced-key", "editable"],
  ["identity.name", "Name", "text", "editable"],
  ["identity.owner", "Logical owner", "text"],
  ["identity.registry", "Registry runtime", "text", "read-only"],
  ["identity.metadata", "Typed metadata", "object", "editable"],
  ["lifecycle.mode", "Persistent, temporary, unspawned or per viewer", "namespaced-key", "editable"],
  ["lifecycle.ttl", "Temporary NPC duration", "integer", "editable"],
  ["lifecycle.spawn", "Spawn", "flag", "editable"],
  ["lifecycle.despawn", "Despawn", "flag", "editable"],
  ["lifecycle.respawn", "Respawn", "object", "editable"],
  ["lifecycle.destroy", "Destroy", "flag", "editable"],
  ["lifecycle.copy", "Copy", "flag", "editable"],
  ["lifecycle.rename", "Rename", "text", "editable"],
  ["lifecycle.change-entity", "Change entity type", "namespaced-key", "editable"],
  ["lifecycle.anchor", "Reusable anchor", "text", "editable"],
  ["lifecycle.template", "Reusable template", "text", "editable"],
  ["lifecycle.activation-range", "Activation range", "decimal", "editable"],
  ["lifecycle.tracking-range", "Tracking range", "decimal", "editable"],
  ["lifecycle.chunk-policy", "Chunk loading policy", "namespaced-key", "editable"],
]);

const NAVIGATION = descriptors("Movement", "Navigator", [
  ["navigation.destination.location", "Coordinate/Location destination", "object", "editable"],
  ["navigation.destination.player", "Reach player", "object", "editable"],
  ["navigation.destination.block", "Reach block/position", "object", "editable"],
  ["navigation.follow", "Follow player, mob or NPC", "object", "editable"],
  ["navigation.chase", "Chase moving target", "object", "editable"],
  ["navigation.minimum-distance", "Minimum distance from target", "decimal", "editable"],
  ["navigation.cancel", "Stop navigation", "flag", "editable"],
  ["navigation.pause", "Pause navigation", "flag", "editable"],
  ["navigation.resume", "Resume navigation", "flag", "editable"],
  ["navigation.vector-path", "Precomputed vector path", "list"],
  ["navigation.custom-strategy", "Registered navigation strategy", "namespaced-key", "requires-capability", TRAIT],
  ["navigation.wander", "Wander in area", "object", "editable"],
  ["navigation.waypoints", "Waypoints and patrols", "list", "editable"],
  ["navigation.jump", "Jump", "object"],
  ["navigation.swim", "Swim", "object"],
  ["navigation.fly", "Fly", "object"],
  ["navigation.teleport", "Teleport", "object", "editable"],
  ["navigation.mount", "Mount or carry entity/NPC", "object", "requires-capability", PAPER],
  ["navigation.speed", "Base speed", "decimal", "editable"],
  ["navigation.speed-modifier", "Local speed multiplier", "decimal", "editable"],
  ["navigation.stop-distance", "Stop distance", "decimal", "editable"],
  ["navigation.path-range", "Path range", "decimal", "editable"],
  ["navigation.path-distance-margin", "Path distance margin", "decimal", "editable"],
  ["navigation.pathfinder", "Pathfinder strategy", "namespaced-key", "editable"],
  ["navigation.water", "Cross water", "boolean", "editable"],
  ["navigation.doors", "Open doors/gates", "boolean", "editable"],
  ["navigation.fall-distance", "Acceptable fall distance", "decimal", "editable"],
  ["navigation.stuck-ticks", "Ticks before stuck", "integer", "editable"],
  ["navigation.stuck-action", "Action when stuck", "namespaced-key", "editable"],
  ["navigation.teleport-margin", "Corrective teleport threshold", "decimal", "editable"],
  ["navigation.aggressive", "Aggressive navigation", "boolean", "editable"],
  ["navigation.attack-range", "Attack range", "decimal", "editable"],
  ["navigation.attack-delay", "Attack delay", "integer", "editable"],
  ["navigation.attack-strategy", "Registered attack strategy", "namespaced-key", "requires-capability", COMBAT],
  ["navigation.target-mapper", "Target mapper and offset", "object"],
  ["navigation.look-at", "Look during navigation", "object", "editable"],
  ["navigation.block-examiners", "Block traversal rules", "list"],
  ["navigation.callbacks", "Progress/completion callbacks", "list", "editable"],
  ["navigation.debug", "Pathfinding diagnostics", "object", "read-only"],
  ["navigation.parameters.default", "Default Navigator parameters", "object", "editable"],
  ["navigation.parameters.local", "Override for current path", "object", "editable"],
  ["navigation.route.linear", "Linear route", "object", "editable"],
  ["navigation.route.wander", "Route wander", "object", "editable"],
  ["navigation.route.guided", "Route guided", "object"],
  ["navigation.waypoint-actions", "Waypoint triggers, pauses, speed and actions", "list", "editable"],
  ["navigation.flocking.alignment", "Flocking alignment", "decimal"],
  ["navigation.flocking.cohesion", "Flocking cohesion", "decimal"],
  ["navigation.flocking.separation", "Flocking separation", "decimal"],
]);

const ORIENTATION = descriptors("Gaze", "Head and body", [
  ["orientation.body", "Body rotation", "object", "editable"],
  ["orientation.head-yaw", "Head yaw", "decimal", "editable"],
  ["orientation.head-pitch", "Head pitch", "decimal", "editable"],
  ["orientation.look-target", "Look at coordinates/player/entity/NPC", "object", "editable"],
  ["orientation.transition", "Instant or gradual rotation", "object", "editable"],
  ["orientation.max-yaw-per-tick", "Max yaw per tick", "decimal", "editable"],
  ["orientation.max-pitch-per-tick", "Max pitch per tick", "decimal", "editable"],
  ["orientation.horizontal-limit", "Horizontal limit", "object", "editable"],
  ["orientation.vertical-limit", "Vertical limit", "object", "editable"],
  ["orientation.head-body-relation", "Head-body relation", "namespaced-key", "editable"],
  ["orientation.per-viewer", "Per-viewer rotation", "object", "requires-capability", PACKET],
  ["look-close.enabled", "LookClose", "boolean", "editable"],
  ["look-close.range", "LookClose range", "decimal", "editable"],
  ["look-close.line-of-sight", "Line of sight/obstacles", "boolean", "editable"],
  ["look-close.target-policy", "Target choice and switching", "object", "editable"],
  ["look-close.random-look", "Random idle look", "object", "editable"],
  ["look-close.random-yaw-pitch", "Random yaw/pitch intervals and ranges", "object", "editable"],
  ["look-close.pause-during-navigation", "Pause during navigation", "boolean", "editable"],
  ["look-close.include-npcs", "Also look at other NPCs", "boolean", "editable"],
]);

const ANIMATION = descriptors("Animations", "Poses and animations", [
  ["animation.swing-main", "Main arm swing", "flag", "editable"],
  ["animation.swing-offhand", "Offhand swing", "flag", "editable"],
  ["animation.critical", "Critical hit", "flag", "editable"],
  ["animation.magic-critical", "Magic critical", "flag", "editable"],
  ["animation.damage", "Damage animation", "flag", "editable"],
  ["animation.eat-use", "Eat/use item", "object", "editable"],
  ["animation.sit", "Sit", "flag", "requires-capability", "theatron:npc.seat"],
  ["animation.sleep", "Sleep", "flag", "editable"],
  ["animation.sneak", "Crouch/stand up", "boolean", "editable"],
  ["animation.elytra", "Start/stop elytra", "boolean", "editable"],
  ["animation.use-main", "Use main-hand item", "boolean", "editable"],
  ["animation.use-offhand", "Use offhand item", "boolean", "editable"],
  ["animation.entity-pose", "Entity-specific pose", "namespaced-key", "editable"],
  ["animation.sequence", "Animation sequence/timeline", "list", "editable"],
  ["armor-stand.head", "Armor stand head angles", "object", "editable", PAPER, undefined, ["minecraft:armor_stand"]],
  ["armor-stand.body", "Armor stand body angles", "object", "editable", PAPER, undefined, ["minecraft:armor_stand"]],
  ["armor-stand.arms", "Armor stand arm angles", "object", "editable", PAPER, undefined, ["minecraft:armor_stand"]],
  ["armor-stand.legs", "Armor stand leg angles", "object", "editable", PAPER, undefined, ["minecraft:armor_stand"]],
]);

const APPEARANCE = descriptors("Appearance", "Skin, equipment and rendering", [
  ["skin.account", "Minecraft account skin", "text", "editable"],
  ["skin.preset", "Catalog skin preset", "object", "editable"],
  ["skin.signed-texture", "Custom texture and signature", "object", "editable"],
  ["skin.update-source", "Update from source", "boolean", "editable"],
  ["skin.copy-player", "Copy player skin", "object", "requires-capability", PAPER],
  ["skin.layers", "Hat, jacket, sleeves e trousers", "object", "editable"],
  ["skin.slim", "Slim model", "boolean", "editable"],
  ["skin.conditional", "Conditional appearance", "list", "requires-capability", PACKET],
  ["equipment.armor", "Full armor", "object", "editable"],
  ["equipment.hands", "Main hand and offhand", "object", "editable"],
  ["equipment.inventory", "Inventory", "list", "editable"],
  ["appearance.cosmetics", "Cosmetic items", "list", "requires-capability", INTEGRATION],
  ["appearance.glow", "Glow and color", "object", "editable", PAPER],
  ["appearance.effects", "Potion effects and visual effects", "list", "editable", PAPER],
  ["appearance.nameplate", "Name and nameplate", "object", "editable"],
  ["appearance.hover-name", "Name on hover", "boolean", "requires-capability", PACKET],
  ["appearance.hologram", "Multiline hologram", "list", "editable"],
  ["appearance.bossbar", "Bossbar", "object", "requires-capability", PAPER],
  ["appearance.sounds", "Ambient, damage and death sounds", "object", "editable", PAPER],
  ["appearance.disguise", "Disguise", "object", "requires-capability", "theatron:npc.disguise"],
  ["appearance.hitbox", "Hitbox", "object", "editable", PAPER],
  ["appearance.scale", "NPC scale", "object", "editable", PAPER, undefined, ["minecraft:player"]],
  ["display.scale", "Display entity scale", "object", "editable", PAPER],
  ["display.rotation", "Display entity rotations", "object", "editable", PAPER],
  ["display.brightness", "Display entity brightness", "object", "editable", PAPER],
  ["display.billboard", "Billboard display entity", "namespaced-key", "editable", PAPER],
  ["display.interpolation", "Display entity interpolation", "object", "editable", PAPER],
  ["display.view-distance", "Display entity view distance", "decimal", "editable", PAPER],
]);

const INTERACTIONS = descriptors("Interactions", "Players and dialogue", [
  ["interaction.right-click", "Right click", "object", "editable"],
  ["interaction.left-click", "Left click", "object", "editable"],
  ["interaction.proximity", "Proximity text/interaction", "object", "editable"],
  ["interaction.command", "Typed command", "object", "editable"],
  ["interaction.execute-as", "Server/player/authorized identity", "namespaced-key", "editable"],
  ["interaction.permission", "Required permission", "text", "editable"],
  ["interaction.delay", "Delay", "integer", "editable"],
  ["interaction.cooldown", "Player/global cooldown", "object", "editable"],
  ["interaction.max-uses", "Maximum uses", "integer", "editable"],
  ["interaction.cost", "Currency, experience or item cost", "object", "requires-capability", "theatron:npc.cost"],
  ["interaction.sequence", "Action sequence", "list", "editable"],
  ["interaction.rotation", "Cyclic/random rotation", "object", "editable"],
  ["interaction.placeholders", "Placeholder player/NPC", "object", "editable"],
  [
    "interaction.placeholder-provider",
    "Provider placeholder",
    "object",
    "requires-capability",
    "theatron:npc.placeholder",
  ],
  ["interaction.shop-gui", "Shop or GUI", "object", "requires-capability", "theatron:npc.gui"],
  ["interaction.speech", "Ordered/random lines", "object", "editable"],
  ["interaction.speech-bubble", "Speech bubble/hologram", "object", "requires-capability", "theatron:npc.hologram"],
  ["interaction.speech-events", "Speech/interaction events", "object", "editable"],
]);

const PHYSICS = descriptors("Physics", "Physics and world", [
  ["physics.gravity", "Gravity", "boolean", "editable", PAPER],
  ["physics.collisions", "Collisions", "boolean", "editable", PAPER],
  ["physics.fluid-push", "Fluid push", "boolean", "editable", PAPER],
  ["physics.knockback", "Knockback", "object", "editable", PAPER],
  ["physics.vulnerability", "Vulnerability/damage protection", "object", "editable"],
  ["physics.targetability", "Targetability", "boolean", "editable"],
  ["physics.health", "Health", "decimal", "editable", PAPER],
  ["physics.attributes", "Minecraft attributes", "object", "editable", PAPER],
  ["physics.respawn", "Physical respawn", "object", "editable"],
  ["physics.hitbox", "Physical hitbox", "object", "editable", PAPER],
  ["physics.forcefield", "Forcefield", "object", "requires-capability", INTEGRATION],
  ["physics.pickup-drop", "Item pickup and drops", "object", "editable", PAPER],
  ["physics.leash", "Leash", "object", "editable", PAPER],
  ["physics.mount", "Mount relations", "object", "editable", PAPER],
  ["physics.controllable", "Rideable and controllable", "boolean", "editable", PAPER],
  ["physics.chunk-loading", "Chunk loading", "object", "requires-capability", PAPER],
  ["physics.environment", "Ambient sounds, effects and events", "object", "editable", PAPER],
  ["world.break-block", "Break blocks", "object", "requires-capability", WORLD],
  ["world.place-block", "Place blocks", "object", "requires-capability", WORLD],
]);

const COMBAT_PROPERTIES = descriptors("Combat", "Basic and advanced", [
  ["combat.target", "Target", "object", "editable"],
  ["combat.aggressive", "Aggressive chase", "boolean", "editable"],
  ["combat.range-delay", "Attack range and delay", "object", "editable"],
  ["combat.strategy", "Attack strategy", "namespaced-key", "editable"],
  ["combat.vulnerability-targetability", "Vulnerability and targetability", "object", "editable"],
  ["combat.targets", "Target list", "list", "requires-capability", COMBAT],
  ["combat.ignore", "Ignore list", "list", "requires-capability", COMBAT],
  ["combat.avoid", "Avoid list", "list", "requires-capability", COMBAT],
  ["combat.guard", "Guard player or NPC", "list", "requires-capability", COMBAT],
  ["combat.groups", "Groups and teams", "list", "requires-capability", COMBAT],
  ["combat.melee-ranged", "Melee/ranged combat", "object", "requires-capability", COMBAT],
  ["combat.respawn", "Combat respawn", "object", "requires-capability", COMBAT],
  ["combat.target-sharing", "Target sharing", "boolean", "requires-capability", COMBAT],
  ["combat.weapons-behaviour", "Range, weapons and behavior", "object", "requires-capability", COMBAT],
]);

const VISIBILITY = descriptors("Visibility", "Per viewer", [
  ["visibility.show-hide", "Show/hide per player", "object", "editable"],
  ["visibility.uuid", "Runtime UUID rules", "list", "editable"],
  ["visibility.permission", "Permission rules", "list", "editable"],
  ["visibility.group", "Group rules", "list", "requires-capability", INTEGRATION],
  ["visibility.distance", "Distance rules", "object", "editable"],
  ["visibility.allowlist", "Allowlist", "list", "editable"],
  ["visibility.denylist", "Denylist", "list", "editable"],
  ["visibility.tab-list", "Player list/tab presence", "boolean", "editable"],
  ["visibility.tracking-range", "Tracking range", "decimal", "editable"],
  ["visibility.activation-range", "Activation range", "decimal", "editable"],
  ["visibility.per-viewer-presentation", "Per-viewer packet presentation", "object", "requires-capability", PACKET],
]);

const ENTITY_PROPERTIES = descriptors("Entity", "Specific properties", [
  ["entity.allay.dance", "Allay: dance", "boolean", "editable", PAPER, undefined, ["minecraft:allay"]],
  [
    "entity.armadillo.state",
    "Armadillo: state",
    "namespaced-key",
    "editable",
    PAPER,
    undefined,
    ["minecraft:armadillo"],
  ],
  ["entity.axolotl.variant", "Axolotl: variant", "namespaced-key", "editable", PAPER, undefined, ["minecraft:axolotl"]],
  ["entity.axolotl.play-dead", "Axolotl: play dead", "boolean", "editable", PAPER, undefined, ["minecraft:axolotl"]],
  ["entity.bat.state", "Bat: awake/hanging", "namespaced-key", "editable", PAPER, undefined, ["minecraft:bat"]],
  [
    "entity.bee.nectar-stinger-anger",
    "Bee: nectar, stinger and anger",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:bee"],
  ],
  ["entity.camel.pose", "Camel: pose", "namespaced-key", "editable", PAPER, undefined, ["minecraft:camel"]],
  ["entity.cat-ocelot.variant-sit-collar", "Cat/Ocelot: variant, sitting and collar", "object", "editable", PAPER],
  ["entity.chicken-cow-pig.variants", "Chicken/Cow/Pig: variants", "object", "editable", PAPER],
  ["entity.creeper.powered", "Creeper: charged", "boolean", "editable", PAPER, undefined, ["minecraft:creeper"]],
  [
    "entity.ender-dragon.phase",
    "Ender Dragon: phase/properties",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:ender_dragon"],
  ],
  [
    "entity.enderman.anger-carried-block",
    "Enderman: anger and block",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:enderman"],
  ],
  ["entity.fox.states", "Fox: variant and states", "object", "editable", PAPER, undefined, ["minecraft:fox"]],
  ["entity.frog.variant", "Frog: variant", "namespaced-key", "editable", PAPER, undefined, ["minecraft:frog"]],
  ["entity.goat.horns", "Goat: horns", "object", "editable", PAPER, undefined, ["minecraft:goat"]],
  ["entity.horse.properties", "Horse: color, type, style, saddle, chest, tame", "object", "editable", PAPER],
  [
    "entity.llama.properties",
    "Llama: color, strength and chest",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:llama"],
  ],
  ["entity.panda.genes-states", "Panda: genes and states", "object", "editable", PAPER, undefined, ["minecraft:panda"]],
  ["entity.parrot-rabbit.variants", "Parrot/Rabbit: variants", "object", "editable", PAPER],
  ["entity.phantom-slime.size", "Phantom/Slime: size", "integer", "editable", PAPER],
  ["entity.piglin.dance", "Piglin: dance", "boolean", "editable", PAPER, undefined, ["minecraft:piglin"]],
  [
    "entity.polar-bear.standing",
    "Polar Bear: standing",
    "boolean",
    "editable",
    PAPER,
    undefined,
    ["minecraft:polar_bear"],
  ],
  ["entity.pufferfish.puff", "Pufferfish: puff", "integer", "editable", PAPER, undefined, ["minecraft:pufferfish"]],
  [
    "entity.sheep.color-sheared",
    "Sheep: color and shearing",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:sheep"],
  ],
  [
    "entity.shulker.peek-color",
    "Shulker: peek and color",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:shulker"],
  ],
  ["entity.sniffer.state", "Sniffer: state", "namespaced-key", "editable", PAPER, undefined, ["minecraft:sniffer"]],
  [
    "entity.snow-golem.pumpkin-snow",
    "Snow Golem: pumpkin and snow",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:snow_golem"],
  ],
  ["entity.spellcaster.spell", "Spellcaster: spell", "namespaced-key", "editable", PAPER],
  [
    "entity.tropical-fish.pattern",
    "Tropical Fish: body, pattern and colors",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:tropical_fish"],
  ],
  ["entity.vex.charging", "Vex: charging", "boolean", "editable", PAPER, undefined, ["minecraft:vex"]],
  [
    "entity.villager.properties",
    "Villager: type, profession, level and animations",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:villager"],
  ],
  [
    "entity.warden.states",
    "Warden: digging, emerging, roaring and anger",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:warden"],
  ],
  [
    "entity.wither.defence",
    "Wither: invulnerability and defense",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:wither"],
  ],
  [
    "entity.wolf.states",
    "Wolf: sitting, angry, tame, interested, collar and variant",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:wolf"],
  ],
  [
    "entity.armor-stand.properties",
    "Armor stand: dedicated properties",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:armor_stand"],
  ],
  ["entity.boat.properties", "Boats: dedicated properties", "object", "editable", PAPER],
  ["entity.minecart.properties", "Minecart: dedicated properties", "object", "editable", PAPER],
  [
    "entity.painting.properties",
    "Painting: dedicated properties",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:painting"],
  ],
  ["entity.item-frame.properties", "Item frame: dedicated properties", "object", "editable", PAPER],
  [
    "entity.area-effect-cloud.properties",
    "Area-effect cloud: dedicated properties",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:area_effect_cloud"],
  ],
  [
    "entity.end-crystal.properties",
    "End crystal: dedicated properties",
    "object",
    "editable",
    PAPER,
    undefined,
    ["minecraft:end_crystal"],
  ],
  ["entity.display.properties", "Display/text/item display: dedicated properties", "object", "editable", PAPER],
]);

const EVENTS = descriptors("Events", "Hook runtime", [
  ...[
    "right-click",
    "left-click",
    "collision",
    "combust",
    "damage-received",
    "damage-dealt",
    "death",
    "spawn",
    "despawn",
    "move",
    "teleport",
    "push",
    "knockback",
    "door-open",
    "look-target-changed",
    "seen-by-player",
    "entity-targets-npc",
    "create",
    "rename",
    "select",
    "remove",
    "trait-add",
    "trait-remove",
  ].map((id) => [`event.${id}`, `Event ${id}`, "object", "read-only"] as const),
  ...["started", "cancelled", "completed", "replaced", "stuck", "callback"].map(
    (id) => [`event.navigation-${id}`, `Navigation ${id}`, "object", "read-only"] as const,
  ),
]);

const TRAITS = descriptors("Trait", "Extension", [
  ["trait.attach", "onAttach", "object", "requires-capability", TRAIT],
  ["trait.spawn", "onSpawn", "object", "requires-capability", TRAIT],
  ["trait.despawn", "onDespawn", "object", "requires-capability", TRAIT],
  ["trait.remove", "onRemove", "object", "requires-capability", TRAIT],
  ["trait.load-save", "load/save", "object", "requires-capability", TRAIT],
  ["trait.run", "bounded periodic run", "object", "requires-capability", TRAIT],
  ["trait.event-handler", "Bukkit/provider event handler", "object", "requires-capability", TRAIT],
]);

export const NPC_CAPABILITY_CATALOG: readonly NpcCapabilityDescriptor[] = Object.freeze([
  ...LIFECYCLE,
  ...NAVIGATION,
  ...ORIENTATION,
  ...ANIMATION,
  ...APPEARANCE,
  ...INTERACTIONS,
  ...PHYSICS,
  ...COMBAT_PROPERTIES,
  ...VISIBILITY,
  ...ENTITY_PROPERTIES,
  ...EVENTS,
  ...TRAITS,
]);

export const NPC_CAPABILITY_KEYS = Object.freeze(NPC_CAPABILITY_CATALOG.map((entry) => entry.key));

const EXECUTABLE_CORE_PROPERTY_KEYS: readonly NamespacedKey[] = Object.freeze([
  "theatron:npc.identity.entity-type",
  "theatron:npc.identity.name",
  "theatron:npc.identity.owner",
  "theatron:npc.identity.metadata",
  "theatron:npc.lifecycle.mode",
  "theatron:npc.lifecycle.ttl",
  "theatron:npc.skin.account",
  "theatron:npc.skin.preset",
  "theatron:npc.skin.signed-texture",
  "theatron:npc.skin.update-source",
  "theatron:npc.skin.slim",
  "theatron:npc.navigation.wander",
  "theatron:npc.navigation.waypoints",
  "theatron:npc.navigation.speed",
  "theatron:npc.navigation.minimum-distance",
  "theatron:npc.navigation.speed-modifier",
  "theatron:npc.navigation.stop-distance",
  "theatron:npc.navigation.path-range",
  "theatron:npc.navigation.path-distance-margin",
  "theatron:npc.navigation.pathfinder",
  "theatron:npc.navigation.water",
  "theatron:npc.navigation.fall-distance",
  "theatron:npc.navigation.stuck-ticks",
  "theatron:npc.navigation.teleport-margin",
  "theatron:npc.look-close.enabled",
  "theatron:npc.look-close.range",
  "theatron:npc.look-close.line-of-sight",
  "theatron:npc.look-close.target-policy",
  "theatron:npc.look-close.random-look",
  "theatron:npc.look-close.random-yaw-pitch",
  "theatron:npc.look-close.pause-during-navigation",
  "theatron:npc.look-close.include-npcs",
  "theatron:npc.orientation.body",
  "theatron:npc.orientation.head-yaw",
  "theatron:npc.orientation.head-pitch",
  "theatron:npc.orientation.look-target",
  "theatron:npc.animation.entity-pose",
  "theatron:npc.animation.sneak",
  "theatron:npc.animation.swing-main",
  "theatron:npc.animation.swing-offhand",
  "theatron:npc.animation.damage",
  "theatron:npc.animation.critical",
  "theatron:npc.animation.magic-critical",
  "theatron:npc.animation.eat-use",
  "theatron:npc.animation.sit",
  "theatron:npc.animation.sleep",
  "theatron:npc.animation.elytra",
  "theatron:npc.animation.use-main",
  "theatron:npc.animation.use-offhand",
  "theatron:npc.equipment.armor",
  "theatron:npc.equipment.hands",
  "theatron:npc.equipment.inventory",
  "theatron:npc.appearance.glow",
  "theatron:npc.appearance.nameplate",
  "theatron:npc.appearance.hologram",
  "theatron:npc.appearance.effects",
  "theatron:npc.appearance.sounds",
  "theatron:npc.appearance.hitbox",
  "theatron:npc.appearance.scale",
  "theatron:npc.physics.gravity",
  "theatron:npc.physics.collisions",
  "theatron:npc.physics.health",
  "theatron:npc.physics.vulnerability",
  "theatron:npc.physics.targetability",
  "theatron:npc.physics.attributes",
  "theatron:npc.physics.hitbox",
  "theatron:npc.physics.pickup-drop",
  "theatron:npc.physics.controllable",
  "theatron:npc.physics.environment",
]);

const EXECUTABLE_ENTITY_PROPERTY_KEYS: readonly NamespacedKey[] = Object.freeze([
  "theatron:npc.entity.allay.dance",
  "theatron:npc.entity.armadillo.state",
  "theatron:npc.entity.axolotl.variant",
  "theatron:npc.entity.axolotl.play-dead",
  "theatron:npc.entity.bat.state",
  "theatron:npc.entity.bee.nectar-stinger-anger",
  "theatron:npc.entity.camel.pose",
  "theatron:npc.entity.cat-ocelot.variant-sit-collar",
  "theatron:npc.entity.chicken-cow-pig.variants",
  "theatron:npc.entity.creeper.powered",
  "theatron:npc.entity.ender-dragon.phase",
  "theatron:npc.entity.fox.states",
  "theatron:npc.entity.frog.variant",
  "theatron:npc.entity.goat.horns",
  "theatron:npc.entity.llama.properties",
  "theatron:npc.entity.panda.genes-states",
  "theatron:npc.entity.parrot-rabbit.variants",
  "theatron:npc.entity.phantom-slime.size",
  "theatron:npc.entity.piglin.dance",
  "theatron:npc.entity.polar-bear.standing",
  "theatron:npc.entity.pufferfish.puff",
  "theatron:npc.entity.sheep.color-sheared",
  "theatron:npc.entity.shulker.peek-color",
  "theatron:npc.entity.sniffer.state",
  "theatron:npc.entity.snow-golem.pumpkin-snow",
  "theatron:npc.entity.spellcaster.spell",
  "theatron:npc.entity.tropical-fish.pattern",
  "theatron:npc.entity.vex.charging",
  "theatron:npc.entity.villager.properties",
  "theatron:npc.entity.wither.defence",
]);

export const NPC_EXECUTABLE_PROPERTY_KEYS: ReadonlySet<NamespacedKey> = Object.freeze(
  new Set([...EXECUTABLE_CORE_PROPERTY_KEYS, ...EXECUTABLE_ENTITY_PROPERTY_KEYS]),
);

const NON_NPC_SCENE_OBJECT_PREFIXES = [
  "theatron:npc.armor-stand.",
  "theatron:npc.display.",
  "theatron:npc.entity.armor-stand.",
  "theatron:npc.entity.boat.",
  "theatron:npc.entity.minecart.",
  "theatron:npc.entity.painting.",
  "theatron:npc.entity.item-frame.",
  "theatron:npc.entity.area-effect-cloud.",
  "theatron:npc.entity.end-crystal.",
  "theatron:npc.entity.display.",
];

const ENTITY_PROPERTY_GROUPS: Readonly<Record<NamespacedKey, readonly NamespacedKey[]>> = Object.freeze({
  "theatron:npc.entity.cat-ocelot.variant-sit-collar": ["minecraft:cat", "minecraft:ocelot"],
  "theatron:npc.entity.chicken-cow-pig.variants": [
    "minecraft:chicken",
    "minecraft:cow",
    "minecraft:pig",
    "minecraft:mooshroom",
  ],
  "theatron:npc.entity.horse.properties": [
    "minecraft:horse",
    "minecraft:donkey",
    "minecraft:mule",
    "minecraft:skeleton_horse",
    "minecraft:zombie_horse",
  ],
  "theatron:npc.entity.parrot-rabbit.variants": ["minecraft:parrot", "minecraft:rabbit"],
  "theatron:npc.entity.phantom-slime.size": ["minecraft:phantom", "minecraft:slime", "minecraft:magma_cube"],
  "theatron:npc.entity.spellcaster.spell": ["minecraft:evoker", "minecraft:illusioner", "minecraft:witch"],
});

export function npcRuntimeSupportForProperty(key: NamespacedKey): Pick<NpcCapabilityDescriptor, "support" | "reason"> {
  if (NPC_EXECUTABLE_PROPERTY_KEYS.has(key)) return { support: "editable" };
  if (NON_NPC_SCENE_OBJECT_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return {
      support: "unsupported-with-reason",
      reason: "Non-living scene object: kept in legacy data, but outside the NPC Studio.",
    };
  }
  return {
    support: "unsupported-with-reason",
    reason: "Known and preserved capability, but not yet wired to a verified runtime executor.",
  };
}

export function npcDescriptorWithRuntimeSupport(descriptor: NpcCapabilityDescriptor): NpcCapabilityDescriptor {
  return {
    ...descriptor,
    ...npcRuntimeSupportForProperty(descriptor.key),
  };
}

export function npcExecutablePropertiesForEntity(entityType: NamespacedKey): NpcCapabilityDescriptor[] {
  const descriptor = npcEntityTypeDescriptor(entityType);
  if (!descriptor) return [];
  const generic = new Set(descriptor.capabilities.genericPropertyKeys);
  return NPC_CAPABILITY_CATALOG.map(npcDescriptorWithRuntimeSupport)
    .filter((property) => property.support === "editable")
    .filter((property) => {
      if (property.entityTypes) return property.entityTypes.includes(entityType);
      if (property.key in ENTITY_PROPERTY_GROUPS)
        return ENTITY_PROPERTY_GROUPS[property.key]?.includes(entityType) ?? false;
      return generic.has(property.key);
    });
}

/**
 * Authoring destination for every catalog row. There is deliberately no "advanced/all" bucket:
 * a capability must have a concrete home or be executable in the NPC Flow.
 */
export type NpcCapabilitySurface = "existing-control" | "appearance" | "behavior" | "inventory" | "flow";

const EXISTING_NPC_CONTROL_KEYS = new Set<string>([
  "theatron:npc.identity.name",
  "theatron:npc.skin.account",
  "theatron:npc.skin.preset",
  "theatron:npc.look-close.enabled",
  "theatron:npc.animation.entity-pose",
  "theatron:npc.appearance.nameplate",
  "theatron:npc.navigation.wander",
  "theatron:npc.navigation.waypoints",
  "theatron:npc.navigation.speed",
  "theatron:npc.combat.target",
  "theatron:npc.equipment.armor",
  "theatron:npc.equipment.hands",
  "theatron:npc.equipment.inventory",
]);

const FLOW_NPC_KEYS = new Set<string>([
  "theatron:npc.lifecycle.spawn",
  "theatron:npc.lifecycle.despawn",
  "theatron:npc.lifecycle.respawn",
  "theatron:npc.lifecycle.destroy",
  "theatron:npc.lifecycle.copy",
  "theatron:npc.lifecycle.rename",
  "theatron:npc.lifecycle.change-entity",
  "theatron:npc.navigation.destination.location",
  "theatron:npc.navigation.destination.player",
  "theatron:npc.navigation.destination.block",
  "theatron:npc.navigation.follow",
  "theatron:npc.navigation.chase",
  "theatron:npc.navigation.cancel",
  "theatron:npc.navigation.pause",
  "theatron:npc.navigation.resume",
  "theatron:npc.navigation.vector-path",
  "theatron:npc.navigation.custom-strategy",
  "theatron:npc.navigation.jump",
  "theatron:npc.navigation.swim",
  "theatron:npc.navigation.fly",
  "theatron:npc.navigation.teleport",
  "theatron:npc.navigation.mount",
  "theatron:npc.navigation.callbacks",
  "theatron:npc.navigation.route.linear",
  "theatron:npc.navigation.route.wander",
  "theatron:npc.navigation.route.guided",
  "theatron:npc.navigation.waypoint-actions",
  "theatron:npc.world.break-block",
  "theatron:npc.world.place-block",
]);

export function npcCapabilitySurface(descriptor: NpcCapabilityDescriptor): NpcCapabilitySurface {
  if (EXISTING_NPC_CONTROL_KEYS.has(descriptor.key)) return "existing-control";
  if (descriptor.section === "Events" || descriptor.section === "Interactions") return "flow";
  if (FLOW_NPC_KEYS.has(descriptor.key)) return "flow";
  if (descriptor.section === "Animations" && !descriptor.key.startsWith("theatron:npc.armor-stand.")) return "flow";
  if (descriptor.section === "Trait") return "flow";
  if (descriptor.key.startsWith("theatron:npc.equipment.") || descriptor.key === "theatron:npc.appearance.cosmetics")
    return "inventory";
  if (["Appearance", "Gaze", "Visibility"].includes(descriptor.section)) return "appearance";
  return "behavior";
}

export const PINNED_NPC_ENTITY_TYPES: readonly NamespacedKey[] = Object.freeze([
  ...NPC_ENTITY_TYPE_CATALOG.map((entry) => entry.key),
]);

export function validateNpcCapabilityCatalog(
  catalog: readonly NpcCapabilityDescriptor[] = NPC_CAPABILITY_CATALOG,
): NpcValidationIssue[] {
  const issues: NpcValidationIssue[] = [];
  const seen = new Set<string>();
  const valueKinds = new Set([
    "flag",
    "boolean",
    "integer",
    "decimal",
    "text",
    "rich-text",
    "namespaced-key",
    "color",
    "list",
    "object",
  ]);
  const supportStates = new Set(["editable", "derived", "read-only", "requires-capability", "unsupported-with-reason"]);
  const runtimeCosts = new Set(["constant", "event", "spatial-index", "bounded-periodic"]);
  for (const [index, descriptor] of catalog.entries()) {
    const path = `properties.${index}`;
    if (!namespaced(descriptor.key))
      issues.push({ path: `${path}.key`, code: "format", message: "Descriptor key must be namespaced" });
    if (seen.has(descriptor.key))
      issues.push({ path: `${path}.key`, code: "duplicate", message: `Duplicate descriptor ${descriptor.key}` });
    seen.add(descriptor.key);
    if (!descriptor.label || !descriptor.section || !descriptor.group)
      issues.push({ path, code: "metadata", message: "Descriptor label, section and group are required" });
    if (!valueKinds.has(descriptor.valueKind))
      issues.push({ path: `${path}.valueKind`, code: "enum", message: "Descriptor value kind is invalid" });
    if (!supportStates.has(descriptor.support))
      issues.push({ path: `${path}.support`, code: "enum", message: "Descriptor support state is invalid" });
    if (!namespaced(descriptor.sourceCapability))
      issues.push({
        path: `${path}.sourceCapability`,
        code: "format",
        message: "Source capability must be namespaced",
      });
    if (!runtimeCosts.has(descriptor.runtimeCost))
      issues.push({ path: `${path}.runtimeCost`, code: "enum", message: "Runtime cost is invalid" });
    for (const [entityIndex, entityType] of (descriptor.entityTypes ?? []).entries()) {
      if (!namespaced(entityType))
        issues.push({
          path: `${path}.entityTypes.${entityIndex}`,
          code: "format",
          message: "Entity type must be namespaced",
        });
    }
    if (descriptor.support === "unsupported-with-reason" && !descriptor.reason)
      issues.push({ path: `${path}.reason`, code: "required", message: "Unsupported descriptors require a reason" });
  }
  return issues;
}

type NpcIssueSink = (path: string, code: string, message: string) => void;

function validateNpcLifecycle(lifecycle: unknown, issue: NpcIssueSink): void {
  if (!record(lifecycle)) {
    issue("lifecycle", "type", "Lifecycle is required");
    return;
  }
  if (!["persistent", "temporary", "unspawned", "per-viewer"].includes(String(lifecycle.mode)))
    issue("lifecycle.mode", "enum", "Invalid lifecycle mode");
  if (lifecycle.mode === "temporary" && (!Number.isInteger(lifecycle.ttlSeconds) || Number(lifecycle.ttlSeconds) < 1))
    issue("lifecycle.ttlSeconds", "range", "Temporary NPCs require a positive TTL");
  if (
    !record(lifecycle.respawn) ||
    typeof lifecycle.respawn.enabled !== "boolean" ||
    !Number.isInteger(lifecycle.respawn.delaySeconds)
  )
    issue("lifecycle.respawn", "type", "Respawn policy is invalid");
}

function validateNpcSkinProperties(properties: Record<string, unknown>, issue: NpcIssueSink): void {
  const scale = properties[NPC_APPEARANCE_SCALE_PROPERTY];
  if (scale !== undefined && (!record(scale) || scale.type !== "object" || !parseNpcScale(scale.value).valid)) {
    issue(
      `properties.${NPC_APPEARANCE_SCALE_PROPERTY}`,
      "scale",
      "NPC scale must be a finite value between 0.0625 and 16",
    );
  }
  const account = properties["theatron:npc.skin.account"];
  const preset = properties["theatron:npc.skin.preset"];
  if (account !== undefined && preset !== undefined) {
    issue("properties", "skin-source", "NPC skin account and preset sources are mutually exclusive");
  }
  if (
    account !== undefined &&
    (!record(account) ||
      account.type !== "text" ||
      typeof account.value !== "string" ||
      !MOJANG_USERNAME_PATTERN.test(account.value.trim()))
  ) {
    issue("properties.theatron:npc.skin.account", "skin-source", "Minecraft account skin requires a valid username");
  }
  if (preset !== undefined) {
    const presetValue = record(preset) && preset.type === "object" && record(preset.value) ? preset.value : null;
    if (!presetValue || typeof presetValue.key !== "string" || !PRESET_SKIN_KEY_PATTERN.test(presetValue.key)) {
      issue("properties.theatron:npc.skin.preset", "skin-source", "Preset skin requires a valid catalog key");
    }
  }
}

function validateNpcProperties(properties: unknown, issue: NpcIssueSink): void {
  const known = new Set(NPC_CAPABILITY_KEYS);
  if (!record(properties)) {
    issue("properties", "type", "Properties must be a map");
    return;
  }
  for (const [key, property] of Object.entries(properties)) {
    if (!namespaced(key)) issue(`properties.${key}`, "key", "Property keys must be namespaced");
    else if (!known.has(key)) issue(`properties.${key}`, "unknown", "Unknown properties belong in extensions");
    if (!validPropertyValue(property)) issue(`properties.${key}`, "value", "Invalid typed property value");
  }
  validateNpcSkinProperties(properties, issue);
}

function validateNpcTraits(traits: unknown, issue: NpcIssueSink): void {
  if (!Array.isArray(traits)) {
    issue("traits", "type", "Traits must be an array");
    return;
  }
  for (const [index, trait] of traits.entries()) {
    if (!record(trait) || !namespaced(trait.id) || !Number.isInteger(trait.version) || !record(trait.config))
      issue(`traits.${index}`, "type", "Trait binding is invalid");
  }
}

function validateNpcExtensions(extensions: unknown, issue: NpcIssueSink): void {
  if (extensions === undefined) return;
  if (!record(extensions)) {
    issue("extensions", "type", "Extensions must be a map");
    return;
  }
  for (const key of Object.keys(extensions))
    if (!namespaced(key)) issue(`extensions.${key}`, "key", "Extension keys must be namespaced");
}

export function validateNpcDefinitionV2(value: unknown): { valid: boolean; issues: NpcValidationIssue[] } {
  const issues: NpcValidationIssue[] = [];
  const issue: NpcIssueSink = (path, code, message) => issues.push({ path, code, message });
  if (!record(value))
    return { valid: false, issues: [{ path: "", code: "type", message: "NPC Definition must be an object" }] };
  if (value.schemaVersion !== NPC_SCHEMA_VERSION_V2)
    issue("schemaVersion", "unsupported", "NPC schema version 2 is required");
  if (!namespaced(value.id)) issue("id", "format", "A namespaced NPC id is required");
  if (typeof value.name !== "string" || value.name.trim().length < 1 || value.name.length > 64)
    issue("name", "length", "Name must contain 1-64 characters");
  if (!namespaced(value.entityType)) issue("entityType", "format", "A namespaced entity type is required");
  validateNpcLifecycle(value.lifecycle, issue);
  validateNpcProperties(value.properties, issue);
  validateNpcTraits(value.traits, issue);
  validateNpcExtensions(value.extensions, issue);
  for (const forbidden of findForbiddenKeys(value))
    issue(forbidden, "portability", "Tenant, server and player identifiers are forbidden in NPC Definitions");
  return { valid: issues.length === 0, issues };
}

/** Pure migration for npc.kind v1 and the shared npc-kit/world shapes. */
export function migrateLegacyNpcToV2(source: Record<string, unknown>, id: NamespacedKey): NpcDefinitionV2 {
  const properties: Record<NamespacedKey, ContentPropertyValue> = {};
  const set = (key: NamespacedKey, value: ContentPropertyValue | undefined) => {
    if (value) properties[key] = value;
  };
  set("theatron:npc.identity.name", textValue(source.name));
  set(
    "theatron:npc.identity.metadata",
    source.role ? { type: "object", value: { role: source.role, bio: source.bio ?? "" } } : undefined,
  );
  const skin =
    typeof source.skin === "string" ? source.skin : typeof source.skinUrl === "string" ? source.skinUrl : undefined;
  set("theatron:npc.skin.account", skin ? { type: "text", value: skin } : undefined);
  if (typeof source.roams === "boolean")
    set("theatron:npc.navigation.wander", {
      type: "object",
      value: { enabled: source.roams, radius: numberOr(source.roamRadius, 8) },
    });
  if (typeof source.movement === "string")
    set("theatron:npc.navigation.wander", {
      type: "object",
      value: {
        mode: source.movement,
        radius: numberOr(source.roamRadius, 8),
        pauseSeconds: numberOr(source.pauseSeconds, 0),
      },
    });
  if (record(source.patrol) && Array.isArray(source.patrol.points))
    set("theatron:npc.navigation.waypoints", {
      type: "list",
      value: source.patrol.points,
    });
  if (typeof source.speed === "string" || typeof source.speed === "number")
    set("theatron:npc.navigation.speed", { type: "decimal", value: speedOf(source.speed) });
  if (typeof source.lookClose === "boolean")
    set("theatron:npc.look-close.enabled", { type: "boolean", value: source.lookClose });
  if (typeof source.pose === "string")
    set("theatron:npc.animation.entity-pose", {
      type: "namespaced-key",
      value: `theatron:${source.pose}` as NamespacedKey,
    });
  if (record(source.nameplate)) set("theatron:npc.appearance.nameplate", { type: "object", value: source.nameplate });
  if (record(source.equipment)) set("theatron:npc.equipment.armor", { type: "object", value: source.equipment });
  if (Array.isArray(source.inventory))
    set("theatron:npc.equipment.inventory", { type: "list", value: source.inventory });
  if (record(source.goal)) set("theatron:npc.combat.target", { type: "object", value: source.goal });
  // Legacy `interactions` are dropped, not preserved: what an NPC does lives on its page (Sprint 154e-3d).
  const mapped = new Set([
    "name",
    "role",
    "bio",
    "skin",
    "skinUrl",
    "roams",
    "roamRadius",
    "movement",
    "pauseSeconds",
    "speed",
    "lookClose",
    "pose",
    "nameplate",
    "equipment",
    "inventory",
    "goal",
    "patrol",
    "interactions",
  ]);
  const unmapped = Object.fromEntries(Object.entries(source).filter(([key]) => !mapped.has(key) && !forbiddenKey(key)));
  return {
    schemaVersion: NPC_SCHEMA_VERSION_V2,
    id,
    name: typeof source.name === "string" && source.name.trim() ? source.name.slice(0, 64) : "NPC",
    entityType: namespaced(source.entityType) ? source.entityType : "minecraft:player",
    lifecycle: {
      mode: "persistent",
      respawn: {
        enabled: record(source.goal) && source.goal.respawnEnabled === true,
        delaySeconds: record(source.goal) ? numberOr(source.goal.respawnSeconds, 30) : 30,
      },
    },
    properties,
    traits: [],
    ...(Object.keys(unmapped).length ? { extensions: { "theatron:legacy-unmapped": unmapped } } : {}),
  };
}

function textValue(value: unknown): ContentPropertyValue | undefined {
  return typeof value === "string" ? { type: "text", value } : undefined;
}

function speedOf(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return value === "slow" ? 0.75 : value === "fast" ? 1.5 : 1;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function namespaced(value: unknown): value is NamespacedKey {
  return typeof value === "string" && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value);
}

/** A typed property value as NPC definitions and placement overrides hold them. */
export function validPropertyValue(value: unknown): value is ContentPropertyValue {
  if (!record(value) || typeof value.type !== "string") return false;
  if (value.type === "flag") return true;
  if (value.type === "boolean") return typeof value.value === "boolean";
  if (value.type === "integer") return Number.isInteger(value.value);
  if (value.type === "decimal") return typeof value.value === "number" && Number.isFinite(value.value);
  if (value.type === "text") return typeof value.value === "string";
  if (value.type === "rich-text")
    return (
      typeof value.value === "string" ||
      (Array.isArray(value.value) && value.value.every((entry) => typeof entry === "string"))
    );
  if (value.type === "namespaced-key") return namespaced(value.value);
  if (value.type === "color")
    return Number.isInteger(value.value) && Number(value.value) >= 0 && Number(value.value) <= 0xffffff;
  if (value.type === "list") return Array.isArray(value.value);
  return value.type === "object" && record(value.value);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function forbiddenKey(key: string): boolean {
  return /^(tenant|tenantId|tenant_id|server|serverId|server_id|playerUuid|player_uuid)$/i.test(key);
}

function findForbiddenKeys(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => findForbiddenKeys(entry, `${path}.${index}`));
  if (!record(value)) return [];
  const prefix = path ? `${path}.` : "";
  return Object.entries(value).flatMap(([key, child]) => [
    ...(forbiddenKey(key) ? [`${prefix}${key}`] : []),
    ...findForbiddenKeys(child, `${prefix}${key}`),
  ]);
}
