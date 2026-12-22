export interface CompositionItemRefSummary {
  id: string;
  compositionId: string;
  definitionId: string;
  key: string;
  label: string;
  textureHash: string;
  textureHashes?: string[];
  textureAssignments?: CustomItemTextureAssignment[];
  modelHash: string | null;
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
  textureHashes: string[];
  textureAssignments: CustomItemTextureAssignment[];
  modelHash: string | null;
  /** The item's `minecraft:rarity`, shown on its catalogue card as a tier; `null` when unset. */
  rarity: ItemRarity | null;
  official: boolean;
  bedrockCoverage: BedrockCoverage | null;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomItemTextureAssignment {
  reference: string;
  textureHash: string;
}

export interface CustomItemImportCandidateInput {
  modelId: string;
  item: CreateCustomItemInput;
}

export interface CustomItemImportSourceFile {
  path: string;
  assetHash: string;
}

export interface CreateCustomItemImportInput {
  operationId: string;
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

export type CustomItemOrigin = "created" | "redeemed";

export const CUSTOM_ITEM_ORIGINS: readonly CustomItemOrigin[] = ["created", "redeemed"];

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

export interface CustomItemVariantInput {
  state: ItemVariantState;
  index?: number;
  modelHash: string;
  textureAssignments: CustomItemTextureAssignment[];
}

export interface CreateCustomItemInput {
  /** Omitted preserves; null restores the previous non-guided attributes. */
  baseAttack?: ItemBaseAttack | null;
  maxStackSize?: number;
  mechanicPresets?: ItemMechanicPreset[];
  expectedExtensionLockDigest?: string;
  interactions?: ItemInteractionBinding[];
  nameStyle?: ItemNameStyle;

  serverId?: string;
  name: string;
  description?: string;
  /** Vanilla item identity; omitted on creation defaults to minecraft:paper. */
  material?: string;
  textureHash: string;
  textureHashes?: string[];
  textureAssignments?: CustomItemTextureAssignment[];
  modelHash?: string;
  variants?: CustomItemVariantInput[];
  lore?: string[];
  rarity?: "common" | "uncommon" | "rare" | "epic";
  glint?: boolean;
  dataComponents?: Record<string, ContentPropertyValue>;
  capabilities?: ContentCapabilityV2[];
  recipes?: ContentRecipe[];
  persistentData?: ContentPersistentEntry[];
  mechanics?: unknown[];
}

export interface UpdateCustomItemInput {
  baseAttack?: ItemBaseAttack | null;
  /** Guided stack capacity convenience; omission preserves current capacity. */
  maxStackSize?: number;
  mechanicPresets?: ItemMechanicPreset[];
  expectedExtensionLockDigest?: string;
  presetServerId?: string;
  recipeServerId?: string;
  /** Omission preserves each gameplay list; an empty array clears it. */
  capabilities?: Exclude<CreateCustomItemInput["capabilities"], undefined>;
  recipes?: Exclude<CreateCustomItemInput["recipes"], undefined>;
  persistentData?: Exclude<CreateCustomItemInput["persistentData"], undefined>;
  mechanics?: Exclude<CreateCustomItemInput["mechanics"], undefined>;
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
  rarity?: Exclude<CreateCustomItemInput["rarity"], undefined> | null;
  glint?: boolean | null;
  /** Omission preserves the current map; an empty map explicitly clears it. */
  dataComponents?: Record<string, ContentPropertyValue>;
}

export const CONTENT_KIND = {
  WORLD: "world",
  GAMEMODE: "gamemode",
  NPC: "npc",
  MARKETPLACE_NPC: "marketplace-npc",
  NPC_RELATION: "npc-relation",
  ITEM: "item",
  REGION: "region",
  WORLD_POINT: "world-point",
  SERVER_SETTINGS: "server-settings",
  RESOURCE_PACK: "resource-pack",
  GLOBAL_FLOW: "global-flow",
  FLOW_BOOK: "flow-book",
  FLOW_PAGE: "flow-page",
  FLOW_GRAPH: "flow-graph",
  VARIABLE: "variable",
  QUEST: "quest",
  EXTERNAL_VALUE: "external-value",
} as const;

export const REGION_SCHEMA_VERSION = 2 as const;

export type ModuleBehaviorKind = "persistent";
export type ModuleAuthoringAvailability = "available" | "compatibility-only" | "unavailable";

export const MODULE_TYPE = {
  POPULATION: "population",
} as const;

export type ModuleCategory =
  "creatures" | "environment" | "player" | "rules" | "movement" | "gameplay" | "ambience" | "world";

export interface ModuleDescriptor {
  type: string;
  label: string;
  hint: string;
  category: ModuleCategory;
  schemaVersion: number;
  jsonSchema: Record<string, unknown>;
  requiredCapabilities: string[];
  targets: ModuleTarget[];
  ownerKind: ModuleTarget;
  /** Persistent behaviors run from owner presence, never from Flow edges. */
  behaviorKind: ModuleBehaviorKind;
  repeatable: boolean;
  authoringAvailability: ModuleAuthoringAvailability;
  runtimeSupport?: "supported" | "unsupported";
  authoringReason?: string;
}

export type ModuleTarget = "region" | "point" | "scenario";

/**
 * One module plugged onto a host. `config` is validated against the module's schema by the
 * engine (a 422 with a field list on failure), exactly like a definition body against its kind.
 */
export interface ModuleInstance {
  /** Stable, author-chosen — lets a rule or another module refer to this instance. */
  id: string;
  type: string;
  schemaVersion: number;
  config: Record<string, unknown>;
}

export interface ContentKindDescriptor {
  kind: string;
  label: string;
  hint: string;
  schemaVersion: number;
  /** JSON Schema (draft 2020-12) for a definition's `body`. Rendered by the web editor. */
  jsonSchema: Record<string, unknown>;
  requiredCapabilities: string[];
  /** True when a scenario may hold at most one definition of this kind. */
  singleton: boolean;
  /** True when a definition of this kind references an asset by content hash. */
  usesAsset: boolean;
  dependencies: ContentDependencyDescriptor[];
  publicationScope?: PublicationScope;
}

export type ContentReferenceScope = "same-scenario" | "same-composition" | "tenant-library";

export type ContentReferenceCyclePolicy = "allowed" | "acyclic";

export type ContentExecutionUnitOwner = "definition" | "placement" | "component" | "scenario-version";

export interface ContentDependencyDescriptor {
  path: string;
  target: {
    resource: "definition" | "placement" | "component";
    kind: string;
  };
  scope: ContentReferenceScope;
  cycles: ContentReferenceCyclePolicy;
  executionUnit: ContentExecutionUnitOwner;
}

export interface DefinitionSummary {
  id: string;
  kind: string;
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

export interface DefinitionDetail extends DefinitionSummary {
  body: Record<string, unknown>;
  assetHash: string | null;
  diagnostics: AuthoringResourceDiagnostic[];
}

export interface CreateDefinitionInput {
  kind: string;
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

export interface LibraryDefinitionSummary {
  id: string;
  kind: string;
  key: string;
  label: string;
  schemaVersion: number;
  lockVersion: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  diagnostics?: AuthoringResourceDiagnostic[];
}

export interface OfficialCopyInfo {
  platformItemVersionId: string;
  version: number;
  platformItemSlug: string;
  bedrockCoverage: BedrockCoverage | null;
}

export interface LibraryDefinitionDetail extends LibraryDefinitionSummary {
  body: Record<string, unknown>;
  authoringMetadata: Record<string, unknown>;
  diagnostics: AuthoringResourceDiagnostic[];
  officialCopy?: OfficialCopyInfo;
}

export interface AuthoringResourceDiagnostic {
  code: string;
  path: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface CreateLibraryDefinitionInput {
  kind: string;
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

export interface ServerCompositionSummary {
  id: string;
  serverId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CompositionComponentSummary {
  id: string;
  compositionId: string;
  kind: string;
  key: string;
  label: string;
  schemaVersion: number;
  lockVersion: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompositionComponentDetail extends CompositionComponentSummary {
  body: Record<string, unknown>;
  authoringMetadata: Record<string, unknown>;
  diagnostics: AuthoringResourceDiagnostic[];
}

export interface CompositionComponentPage {
  items: CompositionComponentSummary[];
  nextCursor: string | null;
}

export interface CreatedCompositionComponentIdentity {
  id: string;
  key: string;
  kind: string;
}

export interface CompositionSaveUnitResult {
  saved: true;
  changedRows: number;
  createdComponents: CreatedCompositionComponentIdentity[];
  revision?: string;
}

export interface CreateCompositionComponentInput {
  kind: string;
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

export interface PlacementSummary {
  id: string;
  compositionId: string | null;
  scenarioDraftId: string | null;
  definitionId: string | null;
  kind: string;
  key: string;
  label: string;
  schemaVersion: number;
  lockVersion: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlacementDetail extends PlacementSummary {
  body: Record<string, unknown>;
  authoringMetadata: Record<string, unknown>;
  diagnostics: AuthoringResourceDiagnostic[];
}

export interface CompositionAuthoringSnapshot {
  composition: ServerCompositionSummary;
  components: CompositionComponentDetail[];
  placements: PlacementDetail[];
  revision: string;
}

export type FocusedAuthoringFamily = "conversation" | "npc-profile" | "scoped-flow" | "flow-book";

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
      page: NpcPageComponentDetail;
      book: FlowBookComponentDetail;
    }
  | {
      kind: "population";
      resourceKey: string;
      region: PlacementDetail;
      moduleId: string;
      inhabitantIndex: number;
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

export function canonicalWorldMapLocalId(value: string): string {
  return (
    trimDashes(
      value
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9_./-]+/g, "-"),
    ).slice(0, 95) || "item"
  );
}

function trimDashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "-") start += 1;
  while (end > start && value[end - 1] === "-") end -= 1;
  return value.slice(start, end);
}

export const FLOW_BOOK_MAX_CHAPTERS = 64;
export const FLOW_BOOK_MAX_PAGES = 256;

export const NPC_CHAPTER = "npcs" as const;
export const REGION_CHAPTER = "regions" as const;
export const POINT_CHAPTER = "points" as const;
export const RESERVED_CHAPTERS = [NPC_CHAPTER, REGION_CHAPTER, POINT_CHAPTER] as const;
export type ReservedChapter = (typeof RESERVED_CHAPTERS)[number];
export const RESERVED_CHAPTER_LABELS: Readonly<Record<ReservedChapter, string>> = {
  npcs: "NPC",
  regions: "Regions",
  points: "Points",
};

export const FLOW_BOOK_NPC_LIMITS = { pages: 512, totalNodes: 8192, totalReferences: 8192 } as const;

export const FLOW_BOOK_PLACE_LIMITS = { pages: 256, totalNodes: 4096, totalReferences: 4096 } as const;

export const FLOW_BOOK_MAX_ALL_PAGES = FLOW_BOOK_MAX_PAGES + FLOW_BOOK_NPC_LIMITS.pages + FLOW_BOOK_PLACE_LIMITS.pages;

export function reservedChapterId(
  chapters: readonly FlowBookChapterEntry[],
  reserved: ReservedChapter,
): string | undefined {
  return chapters.find((chapter) => chapter.reserved === reserved)?.id;
}

export function npcChapterId(chapters: readonly FlowBookChapterEntry[]): string | undefined {
  return reservedChapterId(chapters, NPC_CHAPTER);
}

export const NEW_NPC_LABEL = "New NPC";

export function nextNpcPageLabel(book: Pick<FlowBookBody, "chapters" | "pages"> | null | undefined): string {
  const chapterId = book ? npcChapterId(book.chapters) : undefined;
  const taken = new Set(
    book && chapterId !== undefined
      ? book.pages.filter((page) => page.chapterId === chapterId).map((page) => page.label)
      : [],
  );
  if (!taken.has(NEW_NPC_LABEL)) return NEW_NPC_LABEL;
  let number = 2;
  while (taken.has(`${NEW_NPC_LABEL} ${number}`)) number++;
  return `${NEW_NPC_LABEL} ${number}`;
}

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

export interface ChapterStyle {
  color?: ChapterColor;
  icon?: ChapterIcon;
}

/** Only the halves of a style that are set, so an unset half is absent rather than `undefined`. */
export function chapterStyleOf({ color, icon }: ChapterStyle): ChapterStyle {
  return { ...(color && { color }), ...(icon && { icon }) };
}

export interface FlowBookChapterEntry extends ChapterStyle {
  id: string;
  label: string;
  /** Marks one of the book's reserved chapters (NPCs, Regions, Points); its label stays the author's. */
  reserved?: ReservedChapter;
}

export function chapterColors(chapters: readonly FlowBookChapterEntry[]): Map<string, ChapterColor> {
  const used = new Map<ChapterColor, number>(CHAPTER_COLORS.map((color) => [color, 0]));
  const colors = new Map<string, ChapterColor>();
  const user = chapters.filter((chapter) => !chapter.reserved);
  for (const { color } of user) if (color) used.set(color, (used.get(color) ?? 0) + 1);
  for (const chapter of user) {
    if (!chapter.color) {
      const count = (color: ChapterColor) => used.get(color) ?? 0;
      const pick = CHAPTER_COLORS.reduce((best, color) => (count(color) < count(best) ? color : best));
      used.set(pick, count(pick) + 1);
      colors.set(chapter.id, pick);
    } else colors.set(chapter.id, chapter.color);
  }
  return colors;
}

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

export interface BookPageComponentDetail extends Omit<FlowPageComponentDetail, "body"> {
  body: BookPageBody;
}

export interface NpcPageComponentDetail extends Omit<FlowPageComponentDetail, "body"> {
  body: NpcPageBody;
}

export interface CharacterPageComponentDetail extends Omit<FlowPageComponentDetail, "body"> {
  body: CharacterPageBody;
}

export interface FlowBookAuthoringProjection extends FocusedAuthoringProjectionBase<"flow-book"> {
  book: FlowBookComponentDetail | null;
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

export type NpcPickerPreview = { type: "mojang-account"; username: string } | { type: "preset"; presetKey: string };

export interface PlacementPickerItem {
  id: string;
  key: string;
  kind: "npc" | "region" | "world-point";
  semanticKind?: "poi" | "spawn";
  label: string;
  npcPreview?: NpcPickerPreview;
}

export interface PlacementPickerPage {
  items: PlacementPickerItem[];
  selectedItem?: PlacementPickerItem | null;
  nextCursor: string | null;
}

export interface CreatePlacementInput {
  kind: string;
  key: string;
  label: string;
  definitionId?: string | null;
  body: Record<string, unknown>;
  authoringMetadata?: Record<string, unknown>;
  schemaVersion?: number;
}

export interface UpdatePlacementInput {
  label?: string;
  definitionId?: string | null;
  body?: Record<string, unknown>;
  expectedLockVersion: number;
  schemaVersion?: number;
}

export interface CapturedAuthoringResource {
  kind: string;
  key: string;
  label: string;
  schemaVersion: number;
  body: Record<string, unknown>;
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

export interface CapturedNpcProgram {
  subjectNodeId: string;
  pageId: string;
  label: string;
  flow: ScopedFlow;
  nodeIds: Record<string, string>;
  /** The NPC definition its placements stand for; `null` for a population, whose inhabitants are player-shaped. */
  definitionKey: string | null;
}

export interface CapturedNpcProgramOwner {
  subjectNodeId: string;
  origin: "placement" | "population-inhabitant";
  /** Its runtime identity: the placement's `key`, else its resource id; an inhabitant's generated key. */
  ownerKey: string;
  label: string;
  pageId: string;
  sourceKey: string;
}

export interface CapturedNpcPrograms {
  programs: CapturedNpcProgram[];
  owners: CapturedNpcProgramOwner[];
}

export interface PublishCaptureCandidate {
  sourceHash: string;
  publicationSlices?: PublicationSlice[];
  flowBook?: CapturedFlowBook;
  npcPrograms: CapturedNpcPrograms;
  contributedResources?: RuntimeResource[];
  composition: {
    storyNamespace?: string;
    items?: CapturedAuthoringResource[];
    components: CapturedAuthoringResource[];
    placements: CapturedAuthoringPlacement[];
    scenarioVersions: CapturedScenarioVersionRef[];
  };
  disabledExecutionUnits: Array<{
    owner: "component" | "placement" | "definition" | "scenario-version";
    kind: string;
    key: string;
    label: string;
    reason: string;
  }>;
  diagnostics: AuthoringResourceDiagnostic[];
  publishable: boolean;
}

export interface CapturedFlowBook extends Record<string, unknown> {
  schemaVersion: 2;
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
  compiledGraphs?: CompiledGlobalGameplayEntryGraph[];
  completionPlans?: QuestCompletionPlan[];
  requiredCapabilities?: string[];
}

export interface UpdatePlacementMetadataInput {
  authoringMetadata: Record<string, unknown>;
}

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

export interface CreateCompositionScenarioRefInput {
  scenarioVersionId: string;
}

export interface AssetSummary {
  /** Lowercase hex SHA-256 of the file's bytes. The primary identity — the UUID is not. */
  hash: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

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

export type VersionBump = "major" | "minor" | "patch";

export interface PublishScenarioInput {
  /** An explicit semver. Mutually exclusive with `bump`. */
  version?: string;
  /** Or a bump of the latest published version (from `0.0.0` when none exists). */
  bump?: VersionBump;
}

/**
 * The manifest format's own version. Bumped when the SHAPE below changes in a way an old
 * plugin could misread — not when a content kind is added, which is the whole point of the
 * kinds being data.
 */
export const PACKAGE_MANIFEST_VERSION = 1;

export interface PackagedDefinition {
  kind: string;
  key: string;
  label: string;
  schemaVersion: number;
  body: Record<string, unknown>;
  assetHash: string | null;
}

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
  requiredCapabilities: string[];
  definitions: PackagedDefinition[];
  assets: PackagedAsset[];
  /**
   * SHA-256 over the canonical JSON of this manifest with `contentHash` blanked and every
   * asset `url` removed. Deterministic: publish the same content twice and the hash matches.
   */
  contentHash: string;
}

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
