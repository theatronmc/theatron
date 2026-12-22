/**
 * The authoring contract — Definition → Package → Deploy → Instance (ADR-0014, sprint 02).
 *
 * ## The one idea this file exists to encode
 *
 * A **kind** of content is a NAME plus a SCHEMA, and nothing else. Not a table, not a
 * controller, not a branch in the packager. `world`, `gamemode`, `npc`, `quest` — every one
 * of them is a row in `definitions` whose `body` validated against the schema registered
 * under its kind. Adding a kind is registering a schema; the packager, the version validator,
 * the deploy path and the web editor all keep working without being told.
 *
 * The moment any of them needs a `switch (kind)`, the claim "you can author anything" is
 * false and the seam has been broken. Sprint 02's definition of done tests exactly that by
 * adding a throwaway kind and expecting zero edits elsewhere.
 *
 * ## Portability is the constraint that shapes everything here
 *
 * Nothing in this file may name a tenant, a server or a player. A published package is
 * downloaded by a machine that has never heard of the tenant that authored it (ADR-0014),
 * so an id from our database inside a manifest is a package that only works at home. The
 * engine enforces this structurally — `modules/authoring` and `PACKAGING_MODULE` cannot
 * import `modules/core`, where `Server` lives, so the type is not merely discouraged but
 * unavailable. See `eslint.config.mjs`.
 */

// ---------------------------------------------------------------------------
// Content kinds
// ---------------------------------------------------------------------------

/**
 * A content kind, e.g. `"world"`.
 *
 * Deliberately `string` and NOT a union of the known values. A union would make the registry
 * a lie: every new kind would be a change to this shared package, a rebuild of both apps and
 * a Java mirror — precisely the per-kind cost the registry exists to remove. The
 * authoritative list is whatever the running engine has registered, served by
 * `GET /api/tenants/authoring/kinds`.
 */
export type ContentKind = string;

export interface CompositionItemRefSummary {
  id: string;
  compositionId: string;
  definitionId: string;
  key: string;
  label: string;
  /** Current saved presentation source used by authoring previews. */
  textureHash: string;
  textureHashes?: string[];
  textureAssignments?: CustomItemTextureAssignment[];
  /** Optional authored model used to render compact GUI thumbnails. */
  modelHash: string | null;
  /** Vanilla carrier retained for live-inventory fallback and diagnostics. */
  material: string;
  archived: boolean;
}

export interface CustomItemSummary {
  nameStyle?: ItemNameStyle;
  id: string;
  key: string;
  name: string;
  description: string | null;
  material: string;
  textureHash: string;
  /** Ordered active texture assignments. textureHash remains first for compatibility. */
  textureHashes: string[];
  /** Active source references mapped to immutable owned PNGs. */
  textureAssignments: CustomItemTextureAssignment[];
  modelHash: string | null;
  /** The item's `minecraft:rarity`, shown on its catalogue card as a tier; `null` when unset. */
  rarity: ItemRarity | null;
  /** An Official Copy redeemed from the platform catalogue, not one of the workspace's own items. */
  official: boolean;
  /** An Official Copy's Bedrock Coverage as its version was sold (ADR-0152 §6); `null` for the workspace's own items, which do not store one yet. */
  bedrockCoverage: BedrockCoverage | null;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomItemTextureAssignment {
  /** Terminal source-model texture path after alias resolution. */
  reference: string;
  textureHash: string;
}

export interface CustomItemImportCandidateInput {
  /** Stable archive/folder-relative model identity inside one import operation. */
  modelId: string;
  item: CreateCustomItemInput;
}

export interface CustomItemImportSourceFile {
  path: string;
  assetHash: string;
}

export interface CreateCustomItemImportInput {
  operationId: string;
  /** Complete bounded source batch retained for every candidate, including inactive dependencies. */
  sourceFiles: CustomItemImportSourceFile[];
  models: CustomItemImportCandidateInput[];
}

export type CustomItemImportModelResult =
  | { modelId: string; status: "created" | "existing"; item: LibraryDefinitionDetail }
  | { modelId: string; status: "failed"; error: string };

export interface CustomItemImportResult {
  operationId: string;
  results: CustomItemImportModelResult[];
}

/** Which of the workspace's items a catalogue page lists: its own, or the Official Copies it redeemed. */
export type CustomItemOrigin = "created" | "redeemed";

export const CUSTOM_ITEM_ORIGINS: readonly CustomItemOrigin[] = ["created", "redeemed"];

/** The workspace catalogue query: every filter is optional and narrows the page server-side. */
export type CustomItemPageQuery = {
  search?: string;
  origin?: CustomItemOrigin;
  rarity?: ItemRarity;
  limit: number;
  offset: number;
};

export interface CustomItemPage {
  data: CustomItemSummary[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * One Presentation Variant as the Custom Item API takes it (ADR-0138): the state model and the textures bound to it,
 * ordered like the base model's `textureAssignments`. The document stores it as `presentation.variants[]` plus one
 * model binding and its `forModel` texture bindings.
 */
export interface CustomItemVariantInput {
  state: ItemVariantState;
  index?: number;
  modelHash: string;
  textureAssignments: CustomItemTextureAssignment[];
}

export interface CreateCustomItemInput {
  /** Omitted preserves; null restores the previous non-guided attributes. */
  baseAttack?: ItemBaseAttack | null;
  /** Guided stack capacity convenience; persisted as minecraft:max_stack_size. */
  maxStackSize?: number;
  mechanicPresets?: ItemMechanicPreset[];
  expectedExtensionLockDigest?: string;
  interactions?: ItemInteractionBinding[];
  nameStyle?: ItemNameStyle;

  /** Optional explicit destination; creation and binding commit atomically. */
  serverId?: string;
  name: string;
  description?: string;
  /** Vanilla item identity; omitted on creation defaults to minecraft:paper. */
  material?: string;
  textureHash: string;
  /** Ordered active texture assignments; first entry is the legacy textureHash. */
  textureHashes?: string[];
  /** Canonical source-reference mapping. Preferred for model-backed Items. */
  textureAssignments?: CustomItemTextureAssignment[];
  modelHash?: string;
  /** Presentation Variants; the tenant Studio never offers them (ADR-0138). */
  variants?: CustomItemVariantInput[];
  lore?: string[];
  rarity?: "common" | "uncommon" | "rare" | "epic";
  glint?: boolean;
  /** Canonical Paper data components; target validation remains a publication concern. */
  dataComponents?: Record<string, ContentPropertyValue>;
  /** Gameplay capabilities; the shared Item validators refuse at save what the plugin would refuse. */
  capabilities?: ContentCapabilityV2[];
  recipes?: ContentRecipe[];
  persistentData?: ContentPersistentEntry[];
  /** Retired: only an empty list is accepted, which clears a legacy Item's mechanics. */
  mechanics?: unknown[];
}

export interface UpdateCustomItemInput {
  baseAttack?: ItemBaseAttack | null;
  /** Guided stack capacity convenience; omission preserves current capacity. */
  maxStackSize?: number;
  mechanicPresets?: ItemMechanicPreset[];
  expectedExtensionLockDigest?: string;
  presetServerId?: string;
  /** Server whose Working Draft authoritatively validates an explicit guided recipe change. */
  recipeServerId?: string;
  /** Omission preserves each gameplay list; an empty array clears it. */
  capabilities?: CreateCustomItemInput["capabilities"];
  recipes?: CreateCustomItemInput["recipes"];
  persistentData?: CreateCustomItemInput["persistentData"];
  mechanics?: CreateCustomItemInput["mechanics"];
  /** Omission preserves bindings; an empty array clears them atomically with the Item. */
  interactions?: ItemInteractionBinding[];
  nameStyle?: ItemNameStyle | null;

  expectedLockVersion: number;
  description?: string | null;
  /** Omission preserves the current material; null is not a reset operation. */
  material?: string;
  name?: string;
  textureHash?: string;
  /** Full ordered texture assignment replacement. Omission preserves all assignments. */
  textureHashes?: string[];
  /** Full source-reference assignment replacement. Omission preserves exact matches. */
  textureAssignments?: CustomItemTextureAssignment[];
  modelHash?: string | null;
  /** Omitted preserves the stored variants; an empty list clears them. */
  variants?: CustomItemVariantInput[];
  lore?: string[] | null;
  rarity?: CreateCustomItemInput["rarity"] | null;
  glint?: boolean | null;
  /** Omission preserves the current map; an empty map explicitly clears it. */
  dataComponents?: Record<string, ContentPropertyValue>;
}

/**
 * The kinds the engine ships with. Constants so a caller can name one without a magic
 * string — NOT an exhaustive set, and nothing may treat it as one.
 */
export const CONTENT_KIND = {
  /** A world: schematic asset + where to paste it. Sprint 02's first real content type. */
  WORLD: "world",
  /**
   * A set of game rules — what the product owner called a "modalità". Registered from day
   * one to keep the registry honest: if the second kind needed a code change anywhere
   * outside its own schema file, the seam would already have failed and we would want to
   * know now, not in sprint 04.
   */
  GAMEMODE: "gamemode",
  /**
   * A non-player character: who they are and how they behave, referenced by `key`. Added in
   * sprint 02 as the THIRD kind and the live proof of the seam — a schema file plus one line
   * in the registry, and it authors itself in the Studio with no web code. It is also the
   * first kind whose behaviour (roaming, interacting) will be executed by a plugin capability,
   * which is why its body describes intent and never a plugin.
   */
  NPC: "npc",
  /** A portable market stall NPC with its price list expressed by item/coin keys, not ids. */
  MARKETPLACE_NPC: "marketplace-npc",
  /** A portable relationship edge between two scenario NPC placement keys. */
  NPC_RELATION: "npc-relation",
  /** A portable item document mirrored out of the legacy item catalog JSONB. */
  ITEM: "item",
  /**
   * A place on the map: an ordered polygon, typed policy (pvp, build,
   * entry…) and a list of attached MODULES. A region is where "in this area you can do whatever
   * you want" is made real — not by enumerating every possibility, but because its modules come
   * from an open {@link ModuleDescriptor} registry (the "n8n" idea: unlimited pluggable nodes).
   */
  REGION: "region",
  /** A point on the map: a point of interest or a spawn, as its body's `kind` says. */
  WORLD_POINT: "world-point",
  /** Server-owned settings kept out of the reusable Definition library. */
  SERVER_SETTINGS: "server-settings",
  /** Server-owned uploaded base pack; presentation-only publication scope. */
  RESOURCE_PACK: "resource-pack",
  /** Server-owned global interaction flow, not portable scenario content. */
  GLOBAL_FLOW: "global-flow",
  /** Server-owned navigation aggregate for independent Flow Page canvases. */
  FLOW_BOOK: "flow-book",
  /** One independently saved, server-owned free-form Flow canvas. */
  FLOW_PAGE: "flow-page",
  /** Server-owned standard graph semantics, independent of canvas presentation. */
  FLOW_GRAPH: "flow-graph",
  /** Server-owned typed Story State definition used by Quests and Flow. */
  VARIABLE: "variable",
  /** Server-owned derived Quest definitions and objective subscriptions. */
  QUEST: "quest",
  /** Provider-neutral declaration resolved by an installation-local adapter. */
  EXTERNAL_VALUE: "external-value",
} as const;

/** Current authored/runtime schema for polygon-only Regions. */
export const REGION_SCHEMA_VERSION = 2 as const;

// ---------------------------------------------------------------------------
// Modules — the "n8n" axis: unlimited behaviours you attach to a region
// ---------------------------------------------------------------------------

/**
 * A MODULE is a reusable behaviour you plug onto a region (or later a point/scenario): a NODE
 * in the n8n sense. `population` fills a zone with roaming NPCs; a future `mob-spawner`,
 * `loot-table`, `boss-fight` are each just another registered module. This is a SECOND
 * registry, orthogonal to content kinds: kinds are things you CREATE, modules are behaviours
 * you ATTACH — and both are extended the same way, by registering a schema, never by a
 * `switch`.
 *
 * Like a content kind it is portable: a module's config names intent (roles, counts,
 * behaviour), never a plugin or a server id. A deploy target's capability executes it.
 */
export type ModuleType = string;

export type ModuleBehaviorKind = "persistent";
export type ModuleAuthoringAvailability = "available" | "compatibility-only" | "unavailable";

/** The kinds the engine ships with, as constants — NOT an exhaustive set. */
export const MODULE_TYPE = {
  /** Populate a region with roaming NPCs that have roles and sometimes stop to meet. */
  POPULATION: "population",
} as const;

/**
 * How the module palette is grouped in the flow editor. A plain string, extensible like the
 * rest — a module in a category the UI has no icon for still renders under its name.
 */
export type ModuleCategory =
  "creatures" | "environment" | "player" | "rules" | "movement" | "gameplay" | "ambience" | "world";

/** What the engine publishes about one registered module — the palette the web renders. */
export interface ModuleDescriptor {
  type: ModuleType;
  /** Shown to the author. */
  label: string;
  /** One line under the label in the module palette. */
  hint: string;
  /** Which palette group it belongs to. */
  category: ModuleCategory;
  /** Bumped when the config schema changes incompatibly. Stored on every attached instance. */
  schemaVersion: number;
  /**
   * JSON Schema (draft 2020-12) for what its owner authors of a module instance's `config`: all of it,
   * but a population's crowd, which its page holds (Sprint 154e-3c-3). Rendered by the web.
   */
  jsonSchema: Record<string, unknown>;
  /**
   * Abstract capabilities this module needs at play-time (ADR-0017), e.g. `["npc"]`. Never
   * plugin names — a region carrying a module a target cannot run is reported, not deployed.
   */
  requiredCapabilities: string[];
  /** Where this module may be attached, so the UI only offers it in the right place. */
  targets: ModuleTarget[];
  /** The portable owner whose lifecycle activates this behavior. */
  ownerKind: ModuleTarget;
  /** Persistent behaviors run from owner presence, never from Flow edges. */
  behaviorKind: ModuleBehaviorKind;
  /** Whether one owner may carry more than one instance of this behavior type. */
  repeatable: boolean;
  /** Whether Studio may add this behavior to new authoring. */
  authoringAvailability: ModuleAuthoringAvailability;
  /** Whether protected publication may deploy an existing instance to the supported runtime. */
  runtimeSupport?: "supported" | "unsupported";
  /** Creator-facing explanation for compatibility-only or unavailable behavior. */
  authoringReason?: string;
}

/** What a module can be attached to. `region` is the only host in sprint 02. */
export type ModuleTarget = "region" | "point" | "scenario";

/**
 * One module plugged onto a host. `config` is validated against the module's schema by the
 * engine (a 422 with a field list on failure), exactly like a definition body against its kind.
 */
export interface ModuleInstance {
  /** Stable, author-chosen — lets a rule or another module refer to this instance. */
  id: string;
  type: ModuleType;
  /** The schema version its `config` was validated against, stamped at write time. */
  schemaVersion: number;
  config: Record<string, unknown>;
}

/**
 * What the engine publishes about one registered kind — and the whole reason the web app
 * needs no per-kind code.
 *
 * `jsonSchema` is the zod schema rendered to JSON Schema, so the browser can build a form for
 * a kind that did not exist when the frontend was built. A kind added on the engine appears
 * in the UI on the next page load — that is the test of whether this is a registry or a
 * folder with files in it.
 */
export interface ContentKindDescriptor {
  kind: ContentKind;
  /** Shown to the author. */
  label: string;
  /** One line under the label — these sections are not self-evident from a single word. */
  hint: string;
  /**
   * Bumped when the schema changes incompatibly. Stored on every `Definition` so a package
   * built last month still says which shape its bodies were validated against.
   */
  schemaVersion: number;
  /** JSON Schema (draft 2020-12) for a definition's `body`. Rendered by the web editor. */
  jsonSchema: Record<string, unknown>;
  /**
   * Abstract capabilities a definition of this kind needs at play-time (ADR-0017), e.g.
   * `["world"]`. **Never plugin names** — a package that said "Citizens" would be unportable
   * to a server that solves the same problem differently.
   */
  requiredCapabilities: string[];
  /** True when a scenario may hold at most one definition of this kind. */
  singleton: boolean;
  /** True when a definition of this kind references an asset by content hash. */
  usesAsset: boolean;
  /** First-class references this kind can contain. */
  dependencies: ContentDependencyDescriptor[];
  /** Optional atomic publication scope; omitted kinds remain full-publication-only. */
  publicationScope?: PublicationScope;
}

export type ContentReferenceScope = "same-scenario" | "same-composition" | "tenant-library";

export type ContentReferenceCyclePolicy = "allowed" | "acyclic";

export type ContentExecutionUnitOwner = "definition" | "placement" | "component" | "scenario-version";

export interface ContentDependencyDescriptor {
  path: string;
  target: {
    resource: "definition" | "placement" | "component";
    kind: ContentKind;
  };
  scope: ContentReferenceScope;
  cycles: ContentReferenceCyclePolicy;
  executionUnit: ContentExecutionUnitOwner;
}

// ---------------------------------------------------------------------------
// Definitions and assets
// ---------------------------------------------------------------------------

/** One authored piece of content inside a draft scenario. */
export interface DefinitionSummary {
  id: string;
  kind: ContentKind;
  /**
   * Stable, author-chosen, unique within (scenario, kind). This is the name OTHER
   * definitions refer to — a quest naming the NPC it targets writes `key`, never a UUID,
   * because a UUID is this database's fact and the package must survive leaving it.
   */
  key: string;
  label: string;
  schemaVersion: number;
  updatedAt: string;
}

/** A definition with the authored payload. */
export interface DefinitionDetail extends DefinitionSummary {
  body: Record<string, unknown>;
  /** Content hash of the asset this definition binds, when its kind uses one. */
  assetHash: string | null;
  diagnostics: AuthoringResourceDiagnostic[];
}

/** Request body for creating a definition. `body` is validated against the kind's schema. */
export interface CreateDefinitionInput {
  kind: ContentKind;
  key: string;
  label: string;
  body: Record<string, unknown>;
  assetHash?: string | null;
}

/** Request body for updating one. Re-validated against the kind's CURRENT schema. */
export interface UpdateDefinitionInput {
  key?: string;
  label?: string;
  body?: Record<string, unknown>;
  assetHash?: string | null;
}

/** One reusable tenant-library Definition, independent from scenarios and servers. */
export interface LibraryDefinitionSummary {
  id: string;
  kind: ContentKind;
  key: string;
  label: string;
  schemaVersion: number;
  lockVersion: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  diagnostics?: AuthoringResourceDiagnostic[];
}

/** What a workspace sees on an Official Copy (`authoringMetadata` + the lock columns). */
export interface OfficialCopyInfo {
  platformItemVersionId: string;
  version: number;
  platformItemSlug: string;
  /** The Coverage the bought version was sold with (ADR-0152 §6); `null` on a version published before it existed. */
  bedrockCoverage: BedrockCoverage | null;
}

/** A reusable Definition with its semantic body and editor-only metadata. */
export interface LibraryDefinitionDetail extends LibraryDefinitionSummary {
  body: Record<string, unknown>;
  authoringMetadata: Record<string, unknown>;
  diagnostics: AuthoringResourceDiagnostic[];
  /** Present on an Official Copy (Sprint 183): the Platform Item Version it is pinned and locked to. */
  officialCopy?: OfficialCopyInfo;
}

export interface AuthoringResourceDiagnostic {
  code: string;
  path: string;
  message: string;
  details?: Record<string, unknown>;
}

/** Request body for creating a reusable tenant-library Definition. */
export interface CreateLibraryDefinitionInput {
  kind: ContentKind;
  key: string;
  label: string;
  body: Record<string, unknown>;
  authoringMetadata?: Record<string, unknown>;
  schemaVersion?: number;
}

/** Semantic update: protected by optimistic concurrency and increments `lockVersion`. */
export interface UpdateLibraryDefinitionInput {
  label?: string;
  body?: Record<string, unknown>;
  expectedLockVersion: number;
  schemaVersion?: number;
}

/** Editor-only update: does not affect semantic content or `lockVersion`. */
export interface UpdateLibraryDefinitionMetadataInput {
  authoringMetadata: Record<string, unknown>;
}

/** The slim server-scoped assembly root that replaces the monolithic authored World blob. */
export interface ServerCompositionSummary {
  id: string;
  serverId: string;
  createdAt: string;
  updatedAt: string;
}

/** Server-owned authored resource inside one Server Composition. */
export interface CompositionComponentSummary {
  id: string;
  compositionId: string;
  kind: ContentKind;
  key: string;
  label: string;
  schemaVersion: number;
  lockVersion: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A Composition Component with semantic payload and editor-only metadata. */
export interface CompositionComponentDetail extends CompositionComponentSummary {
  body: Record<string, unknown>;
  authoringMetadata: Record<string, unknown>;
  diagnostics: AuthoringResourceDiagnostic[];
}

/** One cursor-paginated, kind-filtered slice of server-owned components. */
export interface CompositionComponentPage {
  items: CompositionComponentSummary[];
  nextCursor: string | null;
}

/** Stable identities assigned to components created by a successful Save Unit. */
export interface CreatedCompositionComponentIdentity {
  id: string;
  key: string;
  kind: ContentKind;
}

/** Result of a successful, transactional Composition Save Unit. */
export interface CompositionSaveUnitResult {
  saved: true;
  changedRows: number;
  createdComponents: CreatedCompositionComponentIdentity[];
  /** Committed composition revision, when the application seam can return it after the write. */
  revision?: string;
}

/** Request body for creating a server-owned Composition Component. */
export interface CreateCompositionComponentInput {
  kind: ContentKind;
  key: string;
  label: string;
  body: Record<string, unknown>;
  authoringMetadata?: Record<string, unknown>;
  schemaVersion?: number;
}

/** Semantic component update: protected by optimistic concurrency. */
export interface UpdateCompositionComponentInput {
  label?: string;
  body?: Record<string, unknown>;
  expectedLockVersion: number;
  schemaVersion?: number;
}

/** Editor-only component update: last-write-wins and not deployable content. */
export interface UpdateCompositionComponentMetadataInput {
  authoringMetadata: Record<string, unknown>;
}

/** A placed resource inside a Composition, optionally backed by a reusable Definition. */
export interface PlacementSummary {
  id: string;
  compositionId: string | null;
  scenarioDraftId: string | null;
  definitionId: string | null;
  kind: ContentKind;
  key: string;
  label: string;
  schemaVersion: number;
  lockVersion: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A Placement with semantic overrides and editor-only metadata. */
export interface PlacementDetail extends PlacementSummary {
  body: Record<string, unknown>;
  authoringMetadata: Record<string, unknown>;
  diagnostics: AuthoringResourceDiagnostic[];
}

/** One coherent read of the mutable resources that make up a Server Composition. */
export interface CompositionAuthoringSnapshot {
  composition: ServerCompositionSummary;
  components: CompositionComponentDetail[];
  placements: PlacementDetail[];
  revision: string;
}

export type FocusedAuthoringFamily = "conversation" | "npc-profile" | "scoped-flow" | "flow-book";

/** Fields shared by coherent, bounded reads for explicit Authoring Save Units. */
export interface FocusedAuthoringProjectionBase<Family extends FocusedAuthoringFamily> {
  family: Family;
  composition: ServerCompositionSummary;
  revision: string;
}

export interface FlowDestinationSummary {
  kind: "world-point" | "spawn";
  key: string;
  label: string;
}

export interface ConversationReferenceSummary {
  id: string;
  title: string;
}

export interface NpcDisplaySummary {
  name: string;
}

export interface StoryAuthoringResourceSummary {
  key: string;
  label: string;
  updatedAt?: string;
  kind: "variable" | "external";
  type: "boolean" | "integer" | "decimal" | "enum";
  scope: "player" | "server";
  publicAlias?: string;
  enumValues?: string[];
}

export interface ConversationAuthoringProjection extends FocusedAuthoringProjectionBase<"conversation"> {
  conversation: CompositionComponentDetail;
  npc: NpcDisplaySummary;
  destinations: FlowDestinationSummary[];
  storyResources: StoryAuthoringResourceSummary[];
}

/** Bounded reference catalogs available even before a local Conversation has been saved. */
export interface ConversationAuthoringContextProjection extends FocusedAuthoringProjectionBase<"conversation"> {
  destinations: FlowDestinationSummary[];
  storyResources: StoryAuthoringResourceSummary[];
}

export interface NpcProfileRosterSummary {
  resourceKey: string;
  /** The page link is unambiguous only when the page contains one NPC. */
  pageResourceKey?: string;
  kind: "page" | "population";
  label: string;
  groupLabel: string;
}

export interface NpcPatrolRegionSummary {
  key: string;
  label: string;
  vertices: Array<{ x: number; z: number }>;
}

export interface NpcPatrolPointSummary {
  key: string;
  label: string;
  kind: "npc" | "world-point" | "spawn";
  x: number;
  z: number;
}

export type NpcProfileFocus =
  | {
      kind: "page";
      subjectNodeId?: string;
      resourceKey: string;
      /** The NPC page, which the character sheet saves as a `flow-page` save (Sprint 154d). */
      page: NpcPageComponentDetail;
      /** The Flow Book, which deleting the NPC from the roster saves. */
      book: FlowBookComponentDetail;
    }
  | {
      kind: "population";
      resourceKey: string;
      region: PlacementDetail;
      moduleId: string;
      inhabitantIndex: number;
      /** The page owning the module's crowd, which the sheet then saves (Sprint 154e-3b); `null` until one does. */
      page: NpcPageComponentDetail | null;
      /**
       * The Flow Book, when no page owns the crowd yet: the sheet's first save of an inhabitant adds the
       * population's page to it. `null` when a page owns the crowd, or when the server has no book yet.
       */
      book: FlowBookComponentDetail | null;
    };

export interface NpcProfileAuthoringProjection extends FocusedAuthoringProjectionBase<"npc-profile"> {
  focus: NpcProfileFocus | null;
  roster: NpcProfileRosterSummary[];
  patrol: {
    regions: NpcPatrolRegionSummary[];
    points: NpcPatrolPointSummary[];
  };
}

export interface ScopedFlowOwnerSummary {
  scope: "region" | "point" | "spawn";
  key: string;
  label: string;
}

export interface ScopedFlowAuthoringProjection extends FocusedAuthoringProjectionBase<"scoped-flow"> {
  focus: PlacementDetail;
  owner: ScopedFlowOwnerSummary;
  flow: Record<string, unknown> | null;
  conversations: ConversationReferenceSummary[];
  destinations: FlowDestinationSummary[];
  storyResources: StoryAuthoringResourceSummary[];
}

/** Stable fallback used by legacy World rows written before explicit marker/zone ids. */
export function canonicalWorldMapLocalId(value: string): string {
  return (
    value
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9_./-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 95) || "item"
  );
}

/** Bounded navigation fan-out shared by Studio and Engine. */
export const FLOW_BOOK_MAX_CHAPTERS = 64;
export const FLOW_BOOK_MAX_PAGES = 256;

/** The reserved chapter every NPC page lives in (ADR-0117 §1, Sprint 154c). */
export const NPC_CHAPTER = "npcs" as const;
/** The reserved chapters of Region pages, and of Point and Spawn pages (Sprint 155, decision 3). */
export const REGION_CHAPTER = "regions" as const;
export const POINT_CHAPTER = "points" as const;
/** Every reserved chapter a book may hold, one of each. */
export const RESERVED_CHAPTERS = [NPC_CHAPTER, REGION_CHAPTER, POINT_CHAPTER] as const;
/** A reserved chapter holds one kind of page, which lives nowhere else (`inspectFlowBookGraph`). */
export type ReservedChapter = (typeof RESERVED_CHAPTERS)[number];
/** The label a book's reserved chapter takes when the book gains it; the author may rename it. */
export const RESERVED_CHAPTER_LABELS: Readonly<Record<ReservedChapter, string>> = {
  npcs: "NPC",
  regions: "Regions",
  points: "Points",
};

/**
 * NPC pages spend a budget of their own beside the gameplay pages' (Sprint 154d): one page per NPC,
 * so a server's cast never competes with its story for the book's pages, nodes and variable usages.
 */
export const FLOW_BOOK_NPC_LIMITS = { pages: 512, totalNodes: 8192, totalReferences: 8192 } as const;

/**
 * Region, Point and Spawn pages share a third budget (Sprint 155, decisions 3–4): one page per Region,
 * Point or Spawn, at most 256, with the NPC budget's 16 nodes and variable usages a page on average.
 */
export const FLOW_BOOK_PLACE_LIMITS = { pages: 256, totalNodes: 4096, totalReferences: 4096 } as const;

/** Aggregate page capacity, independent of chapter membership or page contents (ADR-0124). */
export const FLOW_BOOK_MAX_ALL_PAGES = FLOW_BOOK_MAX_PAGES + FLOW_BOOK_NPC_LIMITS.pages + FLOW_BOOK_PLACE_LIMITS.pages;

/** The id of the book's reserved chapter, when it has one. */
export function reservedChapterId(
  chapters: readonly FlowBookChapterEntry[],
  reserved: ReservedChapter,
): string | undefined {
  return chapters.find((chapter) => chapter.reserved === reserved)?.id;
}

/** The id of the book's NPCs chapter, when it has one. */
export function npcChapterId(chapters: readonly FlowBookChapterEntry[]): string | undefined {
  return reservedChapterId(chapters, NPC_CHAPTER);
}

export const NEW_NPC_LABEL = "New NPC";

/** A new NPC's name, its page's too: «New NPC», numbered past those the book's NPCs chapter holds. */
export function nextNpcPageLabel(book: Pick<FlowBookBody, "chapters" | "pages"> | null | undefined): string {
  const chapterId = book ? npcChapterId(book.chapters) : undefined;
  const taken = new Set(
    chapterId === undefined ? [] : book!.pages.filter((page) => page.chapterId === chapterId).map((page) => page.label),
  );
  if (!taken.has(NEW_NPC_LABEL)) return NEW_NPC_LABEL;
  let number = 2;
  while (taken.has(`${NEW_NPC_LABEL} ${number}`)) number++;
  return `${NEW_NPC_LABEL} ${number}`;
}

/** The book's reserved chapter, added under its label when the book has none. */
export function reservedChapterIn(
  chapters: readonly FlowBookChapterEntry[],
  reserved: ReservedChapter,
  newChapterId: () => string,
): { chapters: FlowBookChapterEntry[]; chapterId: string } {
  const existing = reservedChapterId(chapters, reserved);
  if (existing !== undefined) return { chapters: [...chapters], chapterId: existing };
  const chapterId = newChapterId();
  return { chapters: [...chapters, { id: chapterId, label: RESERVED_CHAPTER_LABELS[reserved], reserved }], chapterId };
}

/** A book with one new page in a reserved chapter, the chapter added when missing; a book made when there is none. */
export function bookWithChapterPage(
  book: FlowBookBody | null | undefined,
  reserved: ReservedChapter,
  page: { id: string; label: string },
  newChapterId: () => string,
): FlowBookBody {
  const current: FlowBookBody = book ?? { schemaVersion: 1, chapters: [], pages: [] };
  const { chapters, chapterId } = reservedChapterIn(current.chapters, reserved, newChapterId);
  return { ...current, chapters, pages: [...current.pages, { ...page, chapterId }] };
}

/** The palette and icon set an author picks a user chapter's look from (V2.1); reserved chapters take neither. */
export const CHAPTER_COLORS = ["teal", "blue", "orange", "pink", "sand", "slate"] as const;
export type ChapterColor = (typeof CHAPTER_COLORS)[number];
export const CHAPTER_ICONS = [
  "folder",
  "book",
  "scroll",
  "swords",
  "map",
  "flag",
  "trophy",
  "crown",
  "house",
  "shield",
] as const;
export type ChapterIcon = (typeof CHAPTER_ICONS)[number];
export const DEFAULT_CHAPTER_ICON: ChapterIcon = "folder";

/** A user chapter's look: the author's pick, each half optional. */
export interface ChapterStyle {
  color?: ChapterColor;
  icon?: ChapterIcon;
}

/** Only the halves of a style that are set, so an unset half is absent rather than `undefined`. */
export function chapterStyleOf({ color, icon }: ChapterStyle): ChapterStyle {
  return { ...(color && { color }), ...(icon && { icon }) };
}

/** Presentation-only grouping owned by the Flow Book navigation Save Unit. */
export interface FlowBookChapterEntry extends ChapterStyle {
  id: string;
  label: string;
  /** Marks one of the book's reserved chapters (NPCs, Regions, Points); its label stays the author's. */
  reserved?: ReservedChapter;
}

/**
 * The colour every user chapter shows, by id: the author's pick, else the first palette colour that no
 * explicit pick and no earlier chapter uses, else the least used one (ties by palette order). A chapter
 * without a pick is a legacy one: `withChapterColors` writes what is shown so a later pick elsewhere
 * cannot repaint it. Append a chapter to learn the colour a new one will take.
 */
export function chapterColors(chapters: readonly FlowBookChapterEntry[]): Map<string, ChapterColor> {
  const used = new Map<ChapterColor, number>(CHAPTER_COLORS.map((color) => [color, 0]));
  const colors = new Map<string, ChapterColor>();
  const user = chapters.filter((chapter) => !chapter.reserved);
  for (const { color } of user) if (color) used.set(color, used.get(color)! + 1);
  for (const chapter of user) {
    if (!chapter.color) {
      const count = (color: ChapterColor) => used.get(color)!;
      const pick = CHAPTER_COLORS.reduce((best, color) => (count(color) < count(best) ? color : best));
      used.set(pick, count(pick) + 1);
      colors.set(chapter.id, pick);
    } else colors.set(chapter.id, chapter.color);
  }
  return colors;
}

/** The chapters with the colour each one shows written on it; reserved chapters stay as they are. */
export function withChapterColors(chapters: readonly FlowBookChapterEntry[]): FlowBookChapterEntry[] {
  const colors = chapterColors(chapters);
  return chapters.map((chapter) => {
    const color = colors.get(chapter.id);
    return color && !chapter.color ? { ...chapter, color } : chapter;
  });
}

export interface FlowBookPageEntry {
  id: string;
  label: string;
  chapterId: string | null;
}

/** Strict v1 navigation document owned by the single server-scoped Flow Book component. */
export interface FlowBookBody extends Record<string, unknown> {
  schemaVersion: 1;
  chapters: FlowBookChapterEntry[];
  pages: FlowBookPageEntry[];
}

export type { FlowPageBody } from "./flow";
import type { FlowPageBody, ScopedFlow } from "./flow";
import type { BookPageBody } from "./composition/book-pages";
import type { CharacterPageBody } from "./composition/character-page";
import type { NpcPageBody } from "./composition/npc-page";
import type { ItemNameStyle } from "./item-name-style";
import type { ItemRarity } from "./item-rarity";
import type { BedrockCoverage } from "./bedrock-coverage";
import type { ItemVariantState } from "./item-presentation-variants";
import type { ItemBaseAttack } from "./item-base-attack";
import type { ItemMechanicPreset } from "./item-mechanic-presets";
import type { ItemInteractionBinding } from "./item-interactions";
import type { ContentPropertyValue, ContentCapabilityV2, ContentPersistentEntry } from "./content-definition-v2";
import type { ContentRecipe } from "./content-definition";
import type { PublicationScope, PublicationSlice } from "./publication-scope";
import type { FlowBookReferenceUsage, CompiledGlobalGameplayEntryGraph } from "./flow-book-graph";
import type { RuntimeResource } from "./runtime-snapshot";
import type { QuestCompletionPlan } from "./quest-completion-plan";

export interface FlowBookComponentDetail extends Omit<CompositionComponentDetail, "kind" | "body"> {
  kind: "flow-book";
  body: FlowBookBody;
}

export interface FlowPageComponentDetail extends Omit<CompositionComponentDetail, "kind" | "body"> {
  kind: "flow-page";
  body: FlowPageBody;
}

/** A Flow Book page where either kind may be read: a gameplay page, or an NPC page (Sprint 154c). */
export interface BookPageComponentDetail extends Omit<FlowPageComponentDetail, "body"> {
  body: BookPageBody;
}

/** A Flow Book NPC page (Sprint 154c). */
export interface NpcPageComponentDetail extends Omit<FlowPageComponentDetail, "body"> {
  body: NpcPageBody;
}

/** A Flow Book character page: an NPC page or a place page (Sprint 155b). */
export interface CharacterPageComponentDetail extends Omit<FlowPageComponentDetail, "body"> {
  body: CharacterPageBody;
}

/** Bounded read for the Flow workspace: the Book and at most one selected Page. */
export interface FlowBookAuthoringProjection extends FocusedAuthoringProjectionBase<"flow-book"> {
  book: FlowBookComponentDetail | null;
  /** The selected page, of either kind (Sprint 154c). */
  page: BookPageComponentDetail | null;
  nodeIndex: FlowBookNodeIndexEntry[];
  referenceDiagnostics: AuthoringResourceDiagnostic[];
  nodeReferences: FlowBookReferenceUsage[];
  storyResources?: StoryAuthoringResourceSummary[];
}

/** Minimal Flow shell read. Contains Book navigation, never a Page body. */
export interface FlowBookNavigationProjection {
  family: "flow-book";
  destination: "navigation";
  book: FlowBookComponentDetail | null;
  revision: string;
}

export interface FlowBookNodeIndexEntry {
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  pageId: string;
  pageLabel: string;
  chapterId: string | null;
  chapterLabel: string | null;
}

export interface FlowVariableUsage extends FlowBookNodeIndexEntry {
  authoredResource?: {
    owner: "component" | "placement" | "definition";
    id: string;
    key: string;
    kind: string;
  };
  variableKey: string;
  access: "read" | "write";
}

export type StoryValueType = "boolean" | "integer" | "decimal" | "enum";
export type StoryValueScope = "player" | "server";
export type StoryVariableEvolution = { mode: "reset" } | { mode: "rename" | "migrate" | "retain"; fromKey: string };
export type StoryVariableBody =
  | {
      type: "boolean";
      scope: StoryValueScope;
      initialValue: boolean;
      publicAlias?: string;
      evolution?: StoryVariableEvolution;
    }
  | {
      type: "integer";
      scope: StoryValueScope;
      initialValue: number;
      constraints: { min: number; max: number };
      publicAlias?: string;
      evolution?: StoryVariableEvolution;
    }
  | {
      type: "decimal";
      scope: StoryValueScope;
      initialValue: string;
      constraints: { min: string; max: string; scale: number };
      publicAlias?: string;
      evolution?: StoryVariableEvolution;
    }
  | {
      type: "enum";
      scope: StoryValueScope;
      initialValue: string;
      constraints: { values: string[] };
      publicAlias?: string;
      evolution?: StoryVariableEvolution;
    };

/** Server-owned, read-only PlaceholderAPI input. It has no stored initial value. */
export interface ExternalValueBody extends Record<string, unknown> {
  type: "boolean" | "integer" | "decimal";
  scope: StoryValueScope;
  publicAlias: string;
  papiToken: string;
}

/** Compact Variable row used by catalog search. It deliberately has no usage arrays. */
export interface FlowVariableSummary extends CompositionComponentSummary {
  kind: "variable" | "external-value";
  body: StoryVariableBody | ExternalValueBody;
  authoringMetadata: Record<string, unknown>;
}

export interface FlowVariablesCatalogProjection {
  family: "flow-book";
  destination: "variables";
  items: Array<{ variable: FlowVariableSummary }>;
  nextCursor: string | null;
  revision: string;
}

export interface FlowVariableUsagePage {
  items: FlowVariableUsage[];
  nextCursor: string | null;
  total: number;
}

/** Detail loaded only for the selected Variable inspector. */
export interface FlowVariableDetail extends CompositionComponentDetail {
  kind: "variable" | "external-value";
  body: StoryVariableBody | ExternalValueBody;
  usages?: FlowVariableUsagePage;
  origin?: FlowVariableUsage;
  compatibility: {
    readers: number;
    writers: number;
    incompatibleUsages: AuthoringResourceDiagnostic[];
  };
}

/** Small, non-sensitive skin identity used to render an NPC face in authored pickers. */
export type NpcPickerPreview = { type: "mojang-account"; username: string } | { type: "preset"; presetKey: string };

/** Bounded projection used by searchable Quest placement pickers. */
export interface PlacementPickerItem {
  id: string;
  key: string;
  kind: "npc" | "region" | "world-point";
  semanticKind?: "poi" | "spawn";
  label: string;
  npcPreview?: NpcPickerPreview;
}

/** One cursor-paginated picker slice plus the independently resolved current selection. */
export interface PlacementPickerPage {
  items: PlacementPickerItem[];
  selectedItem?: PlacementPickerItem | null;
  nextCursor: string | null;
}

/** Request body for creating a Placement under a Server Composition. */
export interface CreatePlacementInput {
  kind: ContentKind;
  key: string;
  label: string;
  definitionId?: string | null;
  body: Record<string, unknown>;
  authoringMetadata?: Record<string, unknown>;
  schemaVersion?: number;
}

/** Semantic Placement update: protected by optimistic concurrency. */
export interface UpdatePlacementInput {
  label?: string;
  definitionId?: string | null;
  body?: Record<string, unknown>;
  expectedLockVersion: number;
  schemaVersion?: number;
}

export interface CapturedAuthoringResource {
  kind: ContentKind;
  key: string;
  label: string;
  schemaVersion: number;
  body: Record<string, unknown>;
  /**
   * An Item locked to a Platform Item Version (`content_definitions.platform_item_version_id`, Sprint 183): the
   * predicate behind `itemCommandsAllowed` at publication. Absent or null on a tenant-authored Item.
   */
  platformItemVersionId?: string | null;
}

export interface CapturedAuthoringPlacement extends CapturedAuthoringResource {
  definitionKey: string | null;
}

export interface CapturedScenarioVersionRef {
  version: string;
  contentHash: string;
  requiredCapabilities: string[];
  manifest: Record<string, unknown>;
}

/**
 * A character node's interaction as capture hands it to the compiler: checked and reported once,
 * however many placements run it. Several programs may share a page.
 */
export interface CapturedNpcProgram {
  /** Character node identity; page membership is presentation metadata. */
  subjectNodeId: string;
  pageId: string;
  /** The page's own label, which its diagnostics name. */
  label: string;
  flow: ScopedFlow;
  /**
   * Each flow node's node on the page: a trigger's program id names its trigger node. The unconnected
   * right-click capture adds to a page without one has none.
   */
  nodeIds: Record<string, string>;
  /** The NPC definition its placements stand for; `null` for a population, whose inhabitants are player-shaped. */
  definitionKey: string | null;
}

/** Who runs an NPC page's programs: a placement of its NPC, or a population inhabitant below its module's `count`. */
export interface CapturedNpcProgramOwner {
  /** Character whose interaction this occurrence runs. */
  subjectNodeId: string;
  origin: "placement" | "population-inhabitant";
  /** Its runtime identity: the placement's `key`, else its resource id; an inhabitant's generated key. */
  ownerKey: string;
  label: string;
  pageId: string;
  /** The captured placement row it stands on: its NPC placement, or its Region. */
  sourceKey: string;
}

/** Character programs and the runtime occurrences that run them. */
export interface CapturedNpcPrograms {
  programs: CapturedNpcProgram[];
  owners: CapturedNpcProgramOwner[];
}

export interface PublishCaptureCandidate {
  sourceHash: string;
  /** Stable source identities for independently publishable slices. */
  publicationSlices?: PublicationSlice[];
  /** Complete saved foundation, portable and deliberately non-executable. */
  flowBook?: CapturedFlowBook;
  npcPrograms: CapturedNpcPrograms;
  /** Server-scoped module resources captured alongside composition authoring. */
  contributedResources?: RuntimeResource[];
  composition: {
    /** Stable semantic identity for server-local Story State; not a storage or deployment id. */
    storyNamespace?: string;
    /** Complete custom-item closure selected by this Logical Server publication. */
    items?: CapturedAuthoringResource[];
    components: CapturedAuthoringResource[];
    placements: CapturedAuthoringPlacement[];
    scenarioVersions: CapturedScenarioVersionRef[];
  };
  disabledExecutionUnits: Array<{
    owner: "component" | "placement" | "definition" | "scenario-version";
    kind: ContentKind;
    key: string;
    label: string;
    reason: string;
  }>;
  diagnostics: AuthoringResourceDiagnostic[];
  publishable: boolean;
}

export interface CapturedFlowBook extends Record<string, unknown> {
  /** Capture contract version; the authored Flow Book and Pages remain schema v1. */
  schemaVersion: 2;
  /** True when at least one global Event graph or Quest completion plan is executable. */
  executable: boolean;
  chapters: FlowBookChapterEntry[];
  pages: Array<
    FlowBookPageEntry & {
      nodes: Array<Pick<FlowPageBody["nodes"][number], "id" | "nodeType" | "config">>;
      edges: FlowPageBody["edges"];
    }
  >;
  variables: Array<{
    key: string;
    schemaVersion: number;
    body: Record<string, unknown>;
  }>;
  /** Prepared Sprint 96 global graphs; absent when the Book has no global Event root. */
  compiledGraphs?: CompiledGlobalGameplayEntryGraph[];
  /** Prepared Sprint 97 plans, including explicit cross-Page On Quest Completed entries. */
  completionPlans?: QuestCompletionPlan[];
  /** Capability ids required by all prepared executable graphs and plans. */
  requiredCapabilities?: string[];
}

/** Editor-only Placement update. */
export interface UpdatePlacementMetadataInput {
  authoringMetadata: Record<string, unknown>;
}

/** Exact immutable ScenarioVersion included by a Server Composition. */
export interface CompositionScenarioRefSummary {
  id: string;
  compositionId: string;
  scenarioVersionId: string;
  scenarioId: string;
  scenarioTitle: string;
  version: string;
  contentHash: string;
  createdAt: string;
}

/** Request body for adding an exact ScenarioVersion reference to a Composition. */
export interface CreateCompositionScenarioRefInput {
  scenarioVersionId: string;
}

/**
 * An uploaded binary (a schematic today), addressed by the SHA-256 of its bytes.
 *
 * Content addressing is not an optimisation here. It is what lets a package name its assets
 * in a way that survives export: two tenants who upload the same schematic get the same
 * hash, so a package imported elsewhere can discover the bytes are already present rather
 * than re-uploading them.
 */
export interface AssetSummary {
  /** Lowercase hex SHA-256 of the file's bytes. The primary identity — the UUID is not. */
  hash: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Scenarios and versions
// ---------------------------------------------------------------------------

/**
 * A draft workspace: the thing an author edits. Mutable, tenant-owned, never deployed.
 *
 * Named `ScenarioDraft…` rather than `Scenario…` on purpose, and not only to dodge the name
 * still held by E1's server-bound `ScenarioSummary` in `./core`. "Draft" is the true half of
 * the model: this is the mutable side, and publishing snapshots it into an immutable
 * {@link ScenarioVersionSummary}. When E1's scenario type is removed (the data-migration
 * slice), the name is free — but "draft" will still be the more honest one.
 */
export interface ScenarioDraftSummary {
  id: string;
  /** URL-safe, unique within the tenant. Becomes the package's `slug`. */
  slug: string;
  title: string;
  description: string | null;
  definitionCount: number;
  /** Semver of the newest published version, or `null` while nothing is published. */
  latestVersion: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Published versions are portable across tenants. A database trigger rejects updates and deletes.
 */
export interface ScenarioVersionSummary {
  id: string;
  /** Semver, monotonic within the scenario. */
  version: string;
  /** SHA-256 over the canonical manifest — the identity a plugin verifies after download. */
  contentHash: string;
  publishedAt: string;
  /** Bytes of the packaged artifact. */
  sizeBytes: number;
  /** Union of every definition's `requiredCapabilities`. Checked before a deploy is allowed. */
  requiredCapabilities: string[];
}

/** How a publish names its new version: an explicit semver, or a bump of the last one. */
export type VersionBump = "major" | "minor" | "patch";

export interface PublishScenarioInput {
  /** An explicit semver. Mutually exclusive with `bump`. */
  version?: string;
  /** Or a bump of the latest published version (from `0.0.0` when none exists). */
  bump?: VersionBump;
}

// ---------------------------------------------------------------------------
// The package manifest — the wire format
// ---------------------------------------------------------------------------

/**
 * The manifest format's own version. Bumped when the SHAPE below changes in a way an old
 * plugin could misread — not when a content kind is added, which is the whole point of the
 * kinds being data.
 */
export const PACKAGE_MANIFEST_VERSION = 1;

/** One definition, as it appears inside a package. */
export interface PackagedDefinition {
  kind: ContentKind;
  key: string;
  label: string;
  schemaVersion: number;
  body: Record<string, unknown>;
  /** Content hash of the asset this definition binds, or `null`. Resolved via `assets`. */
  assetHash: string | null;
}

/** One asset a package needs, and where to fetch its bytes. */
export interface PackagedAsset {
  hash: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  /**
   * Absolute URL the plugin downloads from, out-of-band over HTTPS.
   *
   * NOT part of the content hash — see {@link PackageManifest.contentHash}. The same package
   * served from a different bucket, a mirror, or an air-gapped copy is the same package, and
   * a hash that changed with the URL would make "is this the artifact I published"
   * unanswerable the first time storage moved.
   */
  url: string;
}

/**
 * What a plugin downloads, verifies and applies. The complete, self-contained description of
 * a playable scenario.
 *
 * **Read the invariant before adding a field:** no tenant id, no server id, no player uuid,
 * no concrete plugin name. If a field cannot be filled in by someone who bought this package
 * from a stranger, it does not belong here.
 */
export interface PackageManifest {
  manifestVersion: number;
  /** The scenario's slug — stable, human-readable, and NOT unique across tenants. */
  slug: string;
  title: string;
  description: string | null;
  version: string;
  /**
   * Abstract capabilities every provider must satisfy for this package to run (ADR-0017).
   * Deployment is refused with a readable message when a server reports none for one of
   * these — better than pasting a world into a server that cannot render its NPCs.
   */
  requiredCapabilities: string[];
  definitions: PackagedDefinition[];
  assets: PackagedAsset[];
  /**
   * SHA-256 over the canonical JSON of this manifest with `contentHash` blanked and every
   * asset `url` removed. Deterministic: publish the same content twice and the hash matches.
   */
  contentHash: string;
}

// ---------------------------------------------------------------------------
// Deployment
// ---------------------------------------------------------------------------

/**
 * Where a deploy is.
 *
 * `pending` is a real, common and NOT exceptional state: deploying to a server that is
 * offline is normal (an operator publishes at their desk, the box boots later), and the
 * `server.connected` handler reconciles it. Modelling that as a failure would make the
 * product feel broken for the most ordinary sequence of events there is.
 */
export const DEPLOYMENT_STATES = [
  /** Recorded, not yet handed to a plugin. The server is offline, or dispatch is in flight. */
  "pending",
  /** The plugin acknowledged the instruction and is downloading. */
  "syncing",
  /** The plugin verified the hash and applied it. This version is what is running. */
  "applied",
  /** The plugin refused or failed. `error` says why. The previous version is still running. */
  "failed",
  /** Superseded by a newer deploy, or rolled back. History, not a live intent. */
  "superseded",
] as const;

export type DeploymentState = (typeof DEPLOYMENT_STATES)[number];

/** One server's binding to one published version. */
export interface DeploymentSummary {
  id: string;
  serverId: string;
  scenarioId: string;
  scenarioVersionId: string;
  version: string;
  state: DeploymentState;
  /** The hash the plugin reported applying. `null` until it says so. */
  appliedHash: string | null;
  error: string | null;
  requestedAt: string;
  appliedAt: string | null;
}
