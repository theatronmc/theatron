import type {
  DiagnosticsBackup,
  DiagnosticsBackupsList,
  DiagnosticsBackupsRequest,
  DiagnosticsChangePreview,
  DiagnosticsChangePreviewRequest,
  DiagnosticsFileContent,
  DiagnosticsFileRequest,
  DiagnosticsFilesPage,
  DiagnosticsFilesRequest,
  DiagnosticsFilesResult,
  DiagnosticsLogRequest,
  DiagnosticsLogResult,
  DiagnosticsLogSnapshot,
  DiagnosticsUnavailable,
  DiagnosticsUnavailableReason,
  GatewayFrame,
  MapManifest,
  MapTile,
  MapViewportComplete,
  MapViewportRejected,
  MapViewportRequest,
  MapViewportStart,
  MapViewportTileChunk,
  NpcPosition,
  PlayerInventory,
  PlayerPosition,
  PlaceholderSuggestionsPage,
  PlaceholderSuggestionsRequest,
  RegionCatalogSnapshot,
  RegionCatalogUnavailable,
  WorldCatalog,
  LinkHello,
  RegionCatalogNotModified,
} from "@apeyron-engineering/shared-types";

export interface LinkSession {
  serverId: string;
  tenantId: string;
  installationId: string;
  connectionId: string;
  nodeId: string;
  connectedAt: Date;
  lastHeartbeatAt: Date;
  pluginVersion?: string;
  pluginTarget?: string;
  minecraftVersion?: string;
  runtimeCapabilities?: string[];
  localDevelopment?: boolean;
  moduleHealth?: Exclude<LinkHello["moduleHealth"], undefined>;

  onlinePlayers?: number;
  tps?: number;

  positions?: PlayerPosition[];

  npcPositions?: NpcPosition[];

  mapViewports?: Map<string, MapViewportAssembly>;
  currentMapViewportByConsumer?: Map<string, string>;

  worldCatalog?: WorldCatalog;
  regionCatalog?: RegionCatalogSnapshot;
  regionCatalogExpiresAt?: number;
  regionCatalogRequest?: {
    requestId: string;
    world: string;
    knownRevision: string | null;
    expiresAt: number;
  };
  regionCatalogUnavailable?: RegionCatalogUnavailable;
  regionCatalogUnavailableExpiresAt?: number;

  inventories?: Map<string, PlayerInventory>;
  placeholderSuggestions?: Map<string, PlaceholderSuggestionsRequestState>;
  diagnostics?: Map<string, DiagnosticsRequestState>;
}

export type DiagnosticsRequestSlot =
  | { kind: "log"; request: DiagnosticsLogRequest }
  | { kind: "files"; request: DiagnosticsFilesRequest }
  | { kind: "file"; request: DiagnosticsFileRequest }
  | { kind: "backups"; request: DiagnosticsBackupsRequest }
  | { kind: "preview"; request: DiagnosticsChangePreviewRequest };

export type DiagnosticsFileContentResult = Omit<DiagnosticsFileContent, "requestId">;
export type DiagnosticsChangePreviewResult = Omit<DiagnosticsChangePreview, "requestId">;
export interface DiagnosticsBackupsResult {
  path: string;
  backups: DiagnosticsBackup[];
}

export type DiagnosticsSlotState =
  | { status: "pending" }
  | { status: "ready"; kind: "log"; result: DiagnosticsLogResult }
  | { status: "ready"; kind: "files"; result: DiagnosticsFilesResult }
  | { status: "ready"; kind: "file"; result: DiagnosticsFileContentResult }
  | { status: "ready"; kind: "backups"; result: DiagnosticsBackupsResult }
  | { status: "ready"; kind: "preview"; result: DiagnosticsChangePreviewResult }
  | { status: "unavailable"; reason: DiagnosticsUnavailableReason | "timeout" };

export interface DiagnosticsRequestState {
  slot: DiagnosticsRequestSlot;
  expiresAt: number;
  result?: Exclude<DiagnosticsSlotState, { status: "pending" }>;
}

export interface PlaceholderSuggestionsRequestState {
  request: PlaceholderSuggestionsRequest;
  expiresAt: number;
  result?: PlaceholderSuggestionsPage | "unavailable";
}

export interface MapViewportAssembly {
  request: MapViewportRequest;
  assemblyDeadlineAt: number | null;
  buildingSnapshotId: number;
  completedSnapshotId?: number;
  expiresAt: number;
  lastRenewedAt: number;
  manifest?: MapManifest;
  expectedTiles?: number;
  chunks: Map<number, MapTile>;
  encodedBytes: number;
  completed?: { manifest: MapManifest; tiles: MapTile[] };
  failure?: "expired" | "rejected";
}

export interface LinkMetrics {
  onlinePlayers?: number;
  tps?: number;
  moduleHealth?: Exclude<LinkHello["moduleHealth"], undefined>;
}

export const SESSION_REGISTRY = Symbol("SESSION_REGISTRY");

export interface SessionRegistry {
  register(session: LinkSession): Promise<LinkSession | null>;

  unregister(serverId: string, connectionId: string): Promise<boolean>;

  touch(serverId: string, connectionId: string, metrics?: LinkMetrics): Promise<boolean>;

  setPositions(serverId: string, connectionId: string, positions: PlayerPosition[]): Promise<boolean>;

  setNpcPositions(serverId: string, connectionId: string, npcPositions: NpcPosition[]): Promise<boolean>;

  requestMapViewport(
    serverId: string,
    connectionId: string,
    request: MapViewportRequest,
  ): Promise<"created" | "renew" | "existing" | "rejected">;

  startMapViewport(serverId: string, connectionId: string, start: MapViewportStart): Promise<boolean>;

  putMapViewportTile(serverId: string, connectionId: string, chunk: MapViewportTileChunk): Promise<boolean>;

  completeMapViewport(serverId: string, connectionId: string, complete: MapViewportComplete): Promise<boolean>;

  rejectMapViewport(serverId: string, connectionId: string, rejected: MapViewportRejected): Promise<boolean>;

  consumeMapViewport(
    serverId: string,
    worldKey: string,
    requestId: string,
  ): Promise<
    { status: "ready"; manifest: MapManifest; tiles: MapTile[] } | { status: "pending" | "expired" | "rejected" } | null
  >;

  setWorldCatalog(serverId: string, connectionId: string, catalog: WorldCatalog): Promise<boolean>;

  setRegionCatalog(serverId: string, connectionId: string, catalog: RegionCatalogSnapshot): Promise<boolean>;

  setRegionCatalogUnavailable(
    serverId: string,
    connectionId: string,
    unavailable: RegionCatalogUnavailable,
  ): Promise<boolean>;

  settleRegionCatalogNotModified(
    serverId: string,
    connectionId: string,
    unchanged: RegionCatalogNotModified,
  ): Promise<boolean>;

  consumeRegionCatalog(
    serverId: string,
    connectionId: string,
    world: string,
  ): Promise<{ snapshot: RegionCatalogSnapshot | null; unavailable: RegionCatalogUnavailable | null }>;

  requestRegionCatalog(
    serverId: string,
    connectionId: string,
    request: { requestId: string; world: string; knownRevision: string | null; force: boolean },
  ): Promise<boolean>;

  setInventory(serverId: string, connectionId: string, uuid: string, inventory: PlayerInventory): Promise<boolean>;

  getInventory(serverId: string, uuid: string): Promise<PlayerInventory | null>;

  requestPlaceholderSuggestions(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<"created" | "existing" | "rejected">;

  getPlaceholderSuggestions(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<PlaceholderSuggestionsPage | "pending" | "unavailable" | null>;

  setPlaceholderSuggestionsPage(
    serverId: string,
    connectionId: string,
    page: PlaceholderSuggestionsPage,
  ): Promise<boolean>;

  setPlaceholderSuggestionsUnavailable(
    serverId: string,
    connectionId: string,
    request: PlaceholderSuggestionsRequest,
  ): Promise<boolean>;

  requestDiagnostics(
    serverId: string,
    connectionId: string,
    slot: DiagnosticsRequestSlot,
  ): Promise<"created" | "existing" | "rejected" | "full">;

  getDiagnostics(serverId: string, connectionId: string, requestId: string): Promise<DiagnosticsSlotState | null>;

  setDiagnosticsLogSnapshot(serverId: string, connectionId: string, snapshot: DiagnosticsLogSnapshot): Promise<boolean>;

  setDiagnosticsFilesPage(serverId: string, connectionId: string, page: DiagnosticsFilesPage): Promise<boolean>;

  setDiagnosticsFileContent(serverId: string, connectionId: string, content: DiagnosticsFileContent): Promise<boolean>;

  setDiagnosticsBackupsList(serverId: string, connectionId: string, list: DiagnosticsBackupsList): Promise<boolean>;

  setDiagnosticsChangePreview(
    serverId: string,
    connectionId: string,
    preview: DiagnosticsChangePreview,
  ): Promise<boolean>;

  setDiagnosticsUnavailable(
    serverId: string,
    connectionId: string,
    unavailable: DiagnosticsUnavailable,
  ): Promise<boolean>;

  get(serverId: string): Promise<LinkSession | null>;

  listByTenant(tenantId: string): Promise<LinkSession[]>;

  listAll(): Promise<LinkSession[]>;

  onlineAmong(serverIds: string[]): Promise<Set<string>>;

  sessionsAmong(serverIds: string[]): Promise<Map<string, LinkSession>>;
}

export const DISPATCH_BUS = Symbol("DISPATCH_BUS");

export interface DispatchBus {
  publish(serverId: string, frame: GatewayFrame): Promise<boolean>;

  onLocalDelivery(handler: (serverId: string, frame: GatewayFrame) => Promise<boolean>): void;
}
