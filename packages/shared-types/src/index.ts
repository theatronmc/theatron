// Type-only DTOs and enums shared across apps.
// Auth contract and error taxonomy (Identity engine): see ./auth.
// No file extension in the specifier: Next's bundler (SWC) rejects explicit ".ts",
// while Bun/Vite/tsc resolve it fine either way.
export * from "./auth";
export * from "./code-unit-order";
// The Interface Language (ADR-0155): en/it resolution shared by the web and the launcher.
export * from "./interface-language";
// The Minecraft-EDU domain contract (modules/core): resource shapes + request bodies.
export * from "./core";
// The player surface (MINECRAFT_MODULE `api/world/*`, ADR-0003) — one shape that the
// tenant contract has no counterpart for.
// The plugin link contract (modules/gateway `/gateway`, ADR-0010). Hand-mirrored in Java —
// see the note at the top of ./gateway before changing anything in it.
export * from "./gateway";
// The platform fleet read model (admin overview + tenant directory): server states, attention lists.
export * from "./fleet";
// The authoring contract (AUTHORING/PACKAGING/DEPLOYMENT, ADR-0014, sprint 02): content
// kinds, definitions, scenario versions, the package manifest, deployment state.
export * from "./authoring";
export * from "./authoring-references";
export * from "./flow-book-graph";
export * from "./story-variable-scan";
export * from "./story-text";
export * from "./flow-capabilities";
export * from "./quest-completion-plan";
// Server game rules (sprint 12): difficulty, game mode, gamerules, and runtime settings.
export * from "./server-rules";
// The server's World blob (sprint 14): deployed world state, canonical hash, rules projection.
// The NPC-kit contract (equipment/goal/inventory) — single source for FE + engine; the Java
// plugin copy is guarded by ./__fixtures__/npc-kit.fixture.json + a text-mirror test.
export * from "./npc-kit";
export * from "./npc-scale";
export * from "./npc-skin-source";
export * from "./preset-skins";
// Capability-composed universal NPC document, catalog and migration (sprint 28 / ADR-0058).
export * from "./npc-definition-v2";
export * from "./npc-orientation";
// Versioned Paper living-entity catalog used by editor, Engine fallback and Citizens reporter.
export * from "./npc-entity-types";
// Typed server Flow nodes, ports and portable NPC references (sprint 24, ADR-0054).
export * from "./flow";
export * from "./flow-extension-node";
export * from "./flow-values";
export * from "./global-gameplay-events";
export * from "./story";
export * from "./minecraft-flow-registries";
// NPC Conversation authoring graph (ADR-0059): Message/Reply trees referenced by NPC Flow.
export * from "./conversation";
// Canonical provider-agnostic Runtime Snapshot contract (sprint 38).
export * from "./runtime-snapshot";
export * from "./region-polygon";
export * from "./region-policy";
export * from "./publication-review";
export * from "./publication-scope";
// Sealed, installation-bound deployment envelopes (sprint 40).
export * from "./deployment-envelope";
// Central resource-pack producer/consumer boundary (ADR-0072, sprints 62-64).
export * from "./plugin-targets";
export * from "./resource-pack-contract";
// The Bundled Gesture Catalog every pack carries (ADR-0111, sprint 139).
export * from "./gesture-catalog";
export * from "./resource-pack-validation";
export * from "./resource-pack-schemas";
export * from "./resource-pack-envelope-metadata";
// The plugin release catalog contract (modules/core, sprint 19, ADR-0038): release channels,
// summaries, the resolved-download shape, and the per-server plugin state.
export * from "./plugin-releases";
// Bedrock Support: Provider Sets, the plan section and the runtime status (Sprint 194, ADR-0147).
export * from "./bedrock";
export * from "./bedrock-coverage";
// Launcher Releases the platform owner publishes and workspace users download (Sprint 180, ADR-0136).
export * from "./launcher-releases";
// Content Studio definitions, recipes and bounded declarative mechanics (sprint 26 / ADR-0056).
export * from "./content-definition";
export * from "./guided-item-recipe";
// Capability-composed universal object model (sprint 27 / ADR-0057). V1 remains exported for migration.
export * from "./content-definition-v2";
export * from "./content-runtime-projection";
export * from "./item-materials";
export * from "./presentation-runtime-projection";
export type { ProductRequirement } from "./product-requirement";
export * from "./workspace-policy";
export * from "./features";
// Which Flow nodes a plan feature unlocks (ADR-0116 §6, Sprint 147).
export * from "./flow-node-features";
// The Composition graph's node families and its portable chapters (ADR-0118, Sprint 153).
export * from "./content-capabilities";
export * from "./composition/families";
export * from "./composition/chapter-library";
export * from "./composition/page-triggers";
export {
  characterPageInteraction,
  characterPageProgram,
  withCharacterPageInteraction,
  type CharacterPageBody,
  type CharacterPageEdge,
  type CharacterPageIssue,
  type CharacterPageKind,
  type CharacterPageProgram,
  type CharacterPageRule,
  type CharacterStanding,
} from "./composition/character-page";
export * from "./composition/npc-page";
export * from "./composition/place-page";
export * from "./composition/book-pages";
export * from "./composition/node-commands";
export * from "./composition/book-commands";
export * from "./composition/draft-allocation";
export * from "./composition/chapter-document";
export * from "./permissions";
export * from "./permission-draft-validator";
export * from "./permission-styled-text";
export * from "./story-diagnostics";

export * from "./quest-flow";
export * from "./quest-objective-order";
export * from "./quest-sidebar-format";
export * from "./quest-objectives";
export * from "./quest-rewards";
export * from "./quest-flow-rewards";
export * from "./quest-flow-compatibility";
export * from "./quest-flow-conditions";
export { regionSpatialProjection, regionSpatialDigest, type RegionSpatialSource } from "./region-reference";
export * from "./item-presentation";
export * from "./gltf-item-model";
export * from "./item-presentation-variants";
export * from "./item-interactions";
export * from "./item-interaction-policy";
export * from "./item-reference";
export * from "./item-name-style";
export * from "./item-rarity";

export * from "./item-mechanic-presets";

export * from "./item-mechanic-review";

export * from "./item-base-attack";
export * from "./item-import";
export { recipeMaterials, targetItemMaterial } from "./item-recipe-target";

export * from "./composition/page-graph";
export * from "./composition/gameplay-contribution";
export * from "./composition/node-inspection";
export * from "./composition/page-authoring-issues";

export * from "./composition/node-identity";

export * from "./public-address";
