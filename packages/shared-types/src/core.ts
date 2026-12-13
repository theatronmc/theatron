/**
 * The CORE_MODULE contract — the shapes the engine's `api/tenants/*` routes answer with,
 * and the request bodies they accept.
 *
 * TYPES ONLY, and hand-written on purpose. The engine's entities are TypeORM classes with
 * decorators and lazy relations; importing them into the browser bundle would pull the
 * ORM in with them. These mirror the JSON that actually crosses the wire — if a field is
 * stripped on the way out (see legacy `licenseKey`), it is optional here.
 *
 * Keep in sync with `apps/engine/src/CORE_MODULE/`.
 */

import type {
  Difficulty,
  ServerGameMode,
  ServerGameRules,
  ServerOperationalSettings,
  ServerRulesProjection,
} from "./server-rules";
import type { ContentDefinitionDocument } from "./content-definition-v2";

// ---- enums (mirror apps/engine/src/CORE_MODULE/database/enums) --------------

export enum ServerType {
  PRIVATE = "PRIVATE",
  SCHOOL = "SCHOOL",
}

export enum MarketplaceNPCCategory {
  BLACKSMITH = "blacksmith",
  FARMER = "farmer",
  FISHERMAN = "fisherman",
  LIBRARIAN = "librarian",
  MINER = "miner",
  WOODCUTTER = "woodcutter",
}

// ---- envelope ---------------------------------------------------------------

/** Every listing answers with this. `total` is the unpaged count. */
export interface PagedResult<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface ListQuery {
  limit?: number;
  offset?: number;
  search?: string;
}

// ---- resources --------------------------------------------------------------

export interface ServerSummary {
  id: string;
  tenantId: string;
  name: string;
  /**
   * What the plugin reported at link time — owned by the handshake, not typed at creation
   * (ADR-0029). `null` until the server first links, rendered `—`; never a placeholder.
   */
  minecraftVersion: string | null;
  /**
   * The operator's create-time version hint (ADR-0029 amendment, sprint 19). Chosen from the
   * plugin-release catalog's `release`-channel MC versions. Orthogonal to `minecraftVersion`:
   * the reported value always wins for display; this is the pre-link fallback. `null` when the
   * operator did not pick one (e.g. an empty catalog at create time).
   */
  declaredMinecraftVersion: string | null;
  type: ServerType;
  aiEngineUrl: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  difficulty: Difficulty | null;
  defaultGameMode: ServerGameMode | null;
  gameRules: ServerGameRules | null;
  operationalSettings: ServerOperationalSettings | null;
  /**
   * Bedrock Support (ADR-0147): off by default. Applies on save through the Server Module Plan,
   * never through publication, and is not part of the runtime snapshot.
   */
  bedrockSupport: boolean;
  // The uploaded base resource pack is deliberately absent: it belongs to the server's
  // `server:resource-pack` Composition Component, with its own Authoring Save Unit and its
  // own scoped publication (sprint 136). Read it from that component, never from here.
  /** The last accepted-for-publication projection, or null if never published. */
  rulesPublished: ServerRulesProjection | null;
  /**
   * Legacy field. ABSENT on every ordinary read; retained so old rows cannot leak it into a
   * screenshot or a log.
   */
  licenseKey?: string;
}

export interface ItemSummary {
  id: string;
  /** `null` marks a shared platform (vanilla) row — the client uses this to label it. */
  tenantId: string | null;
  name: string;
  itemKey: string;
  textureUrl: string;
  minecraftVersion: string;
  isLegacy: boolean;
  contentDefinition: ContentDefinitionDocument | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoinSummary {
  id: string;
  tenantId: string;
  serverId: string;
  name: string;
  symbolUrl: string;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ToolSummary {
  id: string;
  toolKey: string;
  description: string | null;
}

/** A platform `Tool` granted to one server — what NPCs are actually wired to. */
export interface ServerToolSummary {
  id: string;
  tenantId: string;
  serverId: string;
  toolId: string;
  tool?: ToolSummary;
}

export interface ScenarioSummary {
  id: string;
  tenantId: string;
  serverId: string;
  name: string;
  createdAt: string;
  updatedAt: string;

  /**
   * How much is IN this scenario. Present on the LISTING
   * (`GET /api/tenants/servers/:id/scenarios`) and absent from `GET /scenarios/:id`, which
   * is why all three are optional — a detail read does not pay for three subqueries it has
   * no consumer for.
   *
   * The picker rendered a hardcoded `0` before these existed. A number the UI invents is
   * worse than none: it tells someone the scenario is empty, which is precisely what would
   * stop them opening it.
   */
  npcCount?: number;
  relationCount?: number;
  stallCount?: number;
}

export interface NPCSummary {
  id: string;
  tenantId: string;
  scenarioId: string;
  name: string;
  skinUrl: string;
  role: string;
  bio: string;
  createdAt: string;
  updatedAt: string;
  tools?: ServerToolSummary[];
}

export interface NPCRelationSummary {
  id: string;
  tenantId: string;
  scenarioId: string;
  sourceNpcId: string;
  targetNpcId: string;
  type: string;
  description: string;
  isBidirectional: boolean;
}

export interface MarketplaceItemSummary {
  id: string;
  tenantId: string;
  marketplaceNpcId: string;
  itemId: string;
  coinId: string;
  /** Serialized as a NUMBER — the engine converts the `numeric` column on the way out. */
  price: number;
  item?: ItemSummary;
  coin?: CoinSummary;
}

export interface MarketplaceNPCSummary {
  id: string;
  tenantId: string;
  scenarioId: string;
  name: string;
  skinUrl: string;
  category: MarketplaceNPCCategory;
  createdAt: string;
  updatedAt: string;
  items?: MarketplaceItemSummary[];
}

/**
 * What `GET /api/tenants/scenarios/:id/graph` answers with: the whole authored graph in
 * one consistent snapshot, so the node editor never renders an edge whose node it has not
 * loaded.
 */
export interface ScenarioGraph extends ScenarioSummary {
  npcs: NPCSummary[];
  relations: NPCRelationSummary[];
  marketplaceNPCs: MarketplaceNPCSummary[];
}

// ---- request bodies ---------------------------------------------------------

export interface CreateServerInput {
  name: string;
  // No `minecraftVersion`: the REPORTED version is owned by the link handshake, never typed
  // at creation (ADR-0029). `declaredMinecraftVersion` below is the create-time HINT the
  // amendment allows — a different field with a different meaning, not that reported value.
  declaredMinecraftVersion?: string;
  type?: ServerType;
  aiEngineUrl?: string;
}

export type UpdateServerInput = Partial<CreateServerInput> & {
  /** Optimistic token required by explicit Server Settings saves. */
  expectedUpdatedAt?: string;
  active?: boolean;
  difficulty?: Difficulty | null;
  defaultGameMode?: ServerGameMode | null;
  gameRules?: ServerGameRules;
  operationalSettings?: ServerOperationalSettings;
  bedrockSupport?: boolean;
};

export interface CreateCoinInput {
  serverId: string;
  name: string;
  symbolUrl: string;
  isPrimary?: boolean;
}

export type UpdateCoinInput = Partial<
  Omit<CreateCoinInput, "serverId" | "isPrimary">
>;

export interface CreateScenarioInput {
  serverId: string;
  name: string;
}

export interface UpdateScenarioInput {
  name?: string;
}

export interface CreateNPCInput {
  name: string;
  skinUrl: string;
  role: string;
  bio: string;
  /** `server_tools` ids — grants, never catalog `tools` ids. */
  serverToolIds?: string[];
}

/** Omitting `serverToolIds` leaves the tool set alone; `[]` clears it. */
export type UpdateNPCInput = Partial<CreateNPCInput>;

export interface CreateNPCRelationInput {
  sourceNpcId: string;
  targetNpcId: string;
  type: string;
  description: string;
  isBidirectional?: boolean;
}

export type UpdateNPCRelationInput = Partial<
  Omit<CreateNPCRelationInput, "sourceNpcId" | "targetNpcId">
>;

export interface CreateMarketplaceNPCInput {
  name: string;
  skinUrl: string;
  category?: MarketplaceNPCCategory;
}

export type UpdateMarketplaceNPCInput = Partial<CreateMarketplaceNPCInput>;

export interface CreateMarketplaceItemInput {
  itemId: string;
  coinId: string;
  price: number;
}

export type UpdateMarketplaceItemInput = Partial<
  Omit<CreateMarketplaceItemInput, "itemId">
>;

/** Whole-set replacement, so the plugin never observes a half-applied grant list. */
export interface SetServerToolsInput {
  toolIds: string[];
}
