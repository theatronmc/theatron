import type {
  Difficulty,
  ServerGameMode,
  ServerGameRules,
  ServerOperationalSettings,
  ServerRulesProjection,
} from "./server-rules";
import type { ContentDefinitionDocument } from "./content-definition-v2";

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

/** `total` is the unpaged count. */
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

export interface ServerSummary {
  id: string;
  tenantId: string;
  name: string;
  minecraftVersion: string | null;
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
  bedrockSupport: boolean;
  rulesPublished: ServerRulesProjection | null;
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

export interface ScenarioGraph extends ScenarioSummary {
  npcs: NPCSummary[];
  relations: NPCRelationSummary[];
  marketplaceNPCs: MarketplaceNPCSummary[];
}

export interface CreateServerInput {
  name: string;
  declaredMinecraftVersion?: string;
  type?: ServerType;
  aiEngineUrl?: string;
}

export type UpdateServerInput = Partial<CreateServerInput> & {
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

export type UpdateCoinInput = Partial<Omit<CreateCoinInput, "serverId" | "isPrimary">>;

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

export type UpdateNPCRelationInput = Partial<Omit<CreateNPCRelationInput, "sourceNpcId" | "targetNpcId">>;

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

export type UpdateMarketplaceItemInput = Partial<Omit<CreateMarketplaceItemInput, "itemId">>;

export interface SetServerToolsInput {
  toolIds: string[];
}
