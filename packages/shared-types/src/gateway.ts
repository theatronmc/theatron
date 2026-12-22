/**
 * Wire format between the plugin and the engine's `/gateway` endpoint. `Frames.java` in the plugin
 * hand-mirrors these shapes: change both sides and bump `v`.
 */

import type { RegionPolicy } from "./region-policy";

import type { ServerGameMode } from "./server-rules";
import type {
  PluginDependency,
  PluginModuleRelease,
  ProviderCapabilityId,
  ProviderResolutionState,
  ServerModulePlan,
} from "./plugin-releases";
import type { BedrockRuntimeStatus, BedrockPlanStatus } from "./bedrock";

/**
 * Bump for any frame-shape change an old peer could misread; a peer closes with
 * {@link GatewayCloseCode.PROTOCOL_VERSION_MISMATCH} on a `v` it does not know.
 */
export const GATEWAY_PROTOCOL_VERSION = 2;

export const HEARTBEAT_INTERVAL_SECONDS = 30;
export const HEARTBEAT_DEADLINE_MS = HEARTBEAT_INTERVAL_SECONDS * 3 * 1000;

export const GATEWAY_PATH = "/gateway";

/** `id` correlates a reply to its request. `ts` is the sender's ISO-8601 clock, for diagnostics only. */
export interface GatewayFrame<T = unknown> {
  v: number;
  id: string;
  type: GatewayFrameType;
  ts: string;
  payload: T;
}

/** Adding a frame type does not bump `v`: a peer ignores a type it does not know. */
export const GATEWAY_FRAME_TYPES = [
  /** plugin → engine, first frame after the socket opens. Payload: {@link LinkHello}. */
  "link.hello",
  /** engine → plugin, the link is established. Payload: {@link LinkReady}. */
  "link.ready",
  "plugin.update",
  /** engine → plugin, a sealed deployment is ready to download over PoP HTTP. */
  "deployment.available",
  /** plugin → engine, the sealed deployment was downloaded and staged locally. */
  "deployment.staged",
  /** plugin → engine, delivery retained until required server restart. */
  "deployment.deferred",
  /** plugin → engine, the sealed deployment was applied successfully in game. */
  "deployment.applied",
  /** plugin → engine, the sealed deployment could not be downloaded, verified or applied. */
  "deployment.failed",
  /** plugin → engine, liveness. Payload: {@link LinkHeartbeat}. */
  "link.heartbeat",
  /** engine → plugin, heartbeat accepted. Payload: {@link LinkHeartbeatAck}. */
  "link.heartbeat.ack",
  /** engine → plugin, something is wrong. Payload: {@link LinkError}. */
  "link.error",
  /** engine → Content module, request the runtime-owned property and registry catalog. */
  "content.capabilities.request",
  /** plugin → engine, runtime-owned property and registry catalog. */
  "content.capabilities",
  /** engine → NPC provider module, request its live capability/property catalog. */
  "npc.capabilities.request",
  /** NPC provider module → engine, runtime-owned capability/property catalog. */
  "npc.capabilities",
  /** engine → Permissions module, request the current provider compatibility observation. */
  "permission.provider.status.request",
  /** Permissions module → engine, authenticated provider compatibility observation. */
  "permission.provider.status",
  /** engine → Permissions module, capture structural state and bounded historical users. */
  "permission.snapshot.request",
  /** engine → Permissions module, acknowledge a committed page and request exactly one next page. */
  "permission.snapshot.next",
  /** engine → Permissions module, the final page is durably committed and its UUID snapshot may be released. */
  "permission.snapshot.complete",
  /** Permissions module → engine, coherent structural snapshot captured before user paging. */
  "permission.snapshot.structural",
  /** Permissions module → engine, one idempotent bounded historical-user page. */
  "permission.snapshot.users",
  /** Permissions module → engine, terminal snapshot failure. */
  "permission.snapshot.failed",
  "permission.catalog.request",
  "permission.catalog.manifest",
  "permission.catalog.page.request",
  "permission.catalog.page",
  "permission.catalog.complete",
  "permission.catalog",
  /** plugin → engine, where the online players are right now. Payload: {@link PlayerPositions}. */
  "player.positions",
  /** plugin → engine, where the live (Citizens) NPCs are right now. Payload: {@link NpcPositions}. */
  "npc.positions",
  /** engine → plugin, request one bounded live terrain window. */
  "map.viewport.request",
  /** engine → plugin, extend an already-active bounded live terrain window. */
  "map.viewport.renew",
  /** plugin → engine, declare the metadata and deterministic size of a viewport snapshot. */
  "map.viewport.start",
  /** plugin → engine, one indexed tile chunk for a viewport snapshot. */
  "map.viewport.tile",
  /** plugin → engine, close a viewport snapshot after every tile chunk was emitted. */
  "map.viewport.complete",
  /** plugin → engine, the requested viewport cannot be produced. */
  "map.viewport.rejected",
  /** engine → provider module, request one selected-world live Region catalog. */
  "region.catalog.request",
  /** plugin → engine, complete volatile selected-world Region catalog replacement. */
  "region.catalog",
  /** plugin → engine, the requested world still has the Engine's known Region revision. */
  "region.catalog.not-modified",
  /** plugin → engine, requested Region catalog exceeded a bound or could not be observed completely. */
  "region.catalog.unavailable",
  /** plugin → engine, the complete provider-neutral Server World snapshot. Payload: {@link WorldCatalog}. */
  "world.catalog",
  /** engine → plugin, fetch one online player's live inventory. Payload: {@link PlayerInventoryRequest}. */
  "player.inventory.request",
  /** plugin → engine, one player's live inventory snapshot. Payload: {@link PlayerInventory}. */
  "player.inventory",
  /** engine → Quest module, request one page from a live PAPI declaration snapshot. */
  "placeholder.suggestions.request",
  /** Quest module → engine, one bounded suggestion page. */
  "placeholder.suggestions.page",
  /** Quest module → engine, requested suggestion collection or page is unavailable. */
  "placeholder.suggestions.unavailable",
  /** engine → Diagnostics module, request one redacted Server Log Snapshot. Payload: {@link DiagnosticsLogRequest}. */
  "diagnostics.log.request",
  /** Diagnostics module → engine, one redacted Server Log Snapshot. Payload: {@link DiagnosticsLogSnapshot}. */
  "diagnostics.log.snapshot",
  /** engine → Diagnostics module, request one Server File Listing page. Payload: {@link DiagnosticsFilesRequest}. */
  "diagnostics.files.request",
  /** Diagnostics module → engine, one Server File Listing page. Payload: {@link DiagnosticsFilesPage}. */
  "diagnostics.files.page",
  /** Diagnostics module → engine, the requested diagnostic read could not be answered. Payload: {@link DiagnosticsUnavailable}. */
  "diagnostics.unavailable",
  /** engine → Diagnostics module, read one text file with secrets masked. Payload: {@link DiagnosticsFileRequest}. */
  "diagnostics.file.request",
  /** Diagnostics module → engine, one masked text file. Payload: {@link DiagnosticsFileContent}. */
  "diagnostics.file.content",
  /** engine → Diagnostics module, list the Server File Backups of one path. Payload: {@link DiagnosticsBackupsRequest}. */
  "diagnostics.backups.request",
  /** Diagnostics module → engine, the Server File Backups of one path. Payload: {@link DiagnosticsBackupsList}. */
  "diagnostics.backups.list",
  /** engine → Diagnostics module, dry-run one Server File Change for its approval card. Payload: {@link DiagnosticsChangePreviewRequest}. */
  "diagnostics.change.preview.request",
  /** Diagnostics module → engine, the dry-run diff of one Server File Change. Payload: {@link DiagnosticsChangePreview}. */
  "diagnostics.change.preview",
  /** engine → Diagnostics module, apply one approved Server File Change Intent. Payload: {@link DiagnosticsChangeRequest}. */
  "diagnostics.change.request",
  /** Diagnostics module → engine, the outcome of one Server File Change Intent. Payload: {@link DiagnosticsChangeResult}. */
  "diagnostics.change.result",
  /** engine → plugin, disconnect a player now. A moderation intent. Payload: {@link PlayerKick}. */
  "player.kick",
  /** engine → plugin, add a player to the server's own ban list and disconnect. Payload: {@link PlayerBan}. */
  "player.ban",
  /** engine → plugin, mute or unmute a player (plugin-side state). Payload: {@link PlayerMute}. */
  "player.mute",
  /** engine → plugin, set a player's game mode. Payload: {@link PlayerGamemode}. */
  "player.gamemode",
  "player.permission.assign",
  "player.permission.remove",
  "player.permission.promote",
  "player.permission.demote",
  /** engine → plugin, teleport a player to a map-picked point. A control intent. Payload: {@link PlayerTeleport}. */
  "player.teleport",
  "map.render.full.start",
  "map.render.full.resume",
  "map.render.cancel",
  "map.rendering.pause",
  "map.rendering.resume",
  /** plugin → engine, the outcome of a moderation/control intent — settles its ledger row. Payload: {@link PlayerModerateResult}. */
  "player.moderate.result",
  /** plugin → engine, provider-neutral outcome for a rendering control Intent. */
  "map.render.result",
  /** engine → plugin, reset live Story State of the active namespace. Payload: {@link StoryVariablesReset}. */
  "story.variables.reset",
  /** plugin → engine, the outcome of a Story State reset — settles its Intent. Payload: {@link StoryVariablesResetResult}. */
  "story.variables.reset.result",
] as const;

export type GatewayFrameType = (typeof GATEWAY_FRAME_TYPES)[number];

export const PROTECTED_RUNTIME_CAPABILITY = "theatron:protected-runtime.v1";
export { EXTENSION_GRAPH_RUNTIME_CAPABILITY } from "./extensions/graph-publication";
/** Local-checkout runtime authority request; the Engine authorizes it only on a development loopback link. */
export const LOCAL_DEVELOPMENT_CAPABILITY = "theatron:local-development.v1";
export const MAP_VIEWPORT_CAPABILITY = "theatron:map.viewport.v1";
export const REGION_CATALOG_CAPABILITY = "theatron:region.catalog.v1";

export interface PlaceholderSuggestion {
  expansionIdentifier: string;
  placeholder: string;
}

export interface PlaceholderSuggestionsRequest {
  requestId: string;
  search: string;
  cursor?: string;
}

export interface PlaceholderSuggestionsPage extends PlaceholderSuggestionsRequest {
  items: PlaceholderSuggestion[];
  nextCursor: string | null;
}

export type PlaceholderSuggestionsUnavailable = PlaceholderSuggestionsRequest;

export type PlaceholderSuggestionsView =
  | { status: "pending" }
  | { status: "ready"; items: PlaceholderSuggestion[]; nextCursor: string | null }
  | { status: "unavailable" };

export const DIAGNOSTICS_MODULE_ID = "diagnostics";

export const SERVER_FILE_CHANGES_CAPABILITY = "theatron:server-file-changes.v1";

export interface DiagnosticsLogRequest {
  requestId: string;
  maxLines: number;
  maxBytes: number;
}

export interface DiagnosticsLogSnapshot {
  requestId: string;
  lines: string[];
  truncated: boolean;
  capturedAt: string;
}

export interface DiagnosticsFilesRequest {
  requestId: string;
  /** Relative to the server root; `""` is the root itself. */
  path: string;
  cursor?: string;
}

export type DiagnosticsFileKind = "directory" | "file";

export interface DiagnosticsFileEntry {
  name: string;
  kind: DiagnosticsFileKind;
  size: number;
  modifiedAt: string;
}

export interface DiagnosticsFilesPage {
  requestId: string;
  path: string;
  entries: DiagnosticsFileEntry[];
  nextCursor: string | null;
}

export type DiagnosticsUnavailableReason = "not_found" | "busy" | "failed";

export interface DiagnosticsUnavailable {
  requestId: string;
  reason: DiagnosticsUnavailableReason;
}

export type DiagnosticsView<T> =
  | { status: "pending" }
  | { status: "ready"; result: T }
  | { status: "offline" }
  | { status: "module_missing" }
  | { status: "unavailable"; reason: DiagnosticsUnavailableReason | "timeout" };

export type DiagnosticsChange =
  | { op: "edit"; path: string; expectedSha256: string; replacements: { find: string; replace: string }[] }
  | { op: "create"; path: string; content: string }
  | { op: "delete"; path: string; expectedSha256: string }
  | { op: "move"; from: string; to: string; expectedSha256: string }
  | { op: "restore"; path: string; backupId: string };

export type DiagnosticsChangeOp = DiagnosticsChange["op"];

export interface DiagnosticsFileRequest {
  requestId: string;
  path: string;
}

export interface DiagnosticsFileContent {
  requestId: string;
  path: string;
  sha256: string;
  size: number;
  lines: string[];
  /** 1-based line numbers whose secret value was replaced by `[masked]` on the server. */
  maskedLines: number[];
}

export interface DiagnosticsBackupsRequest {
  requestId: string;
  path: string;
}

export interface DiagnosticsBackup {
  backupId: string;
  createdAt: string;
  size: number;
}

export interface DiagnosticsBackupsList {
  requestId: string;
  path: string;
  backups: DiagnosticsBackup[];
}

export interface DiagnosticsChangeHunk {
  /** 1-based first line of `before` in the current file; for a create, 1. */
  line: number;
  before: string[];
  after: string[];
}

export interface DiagnosticsChangePreviewRequest {
  requestId: string;
  change: DiagnosticsChange;
}

export type DiagnosticsChangeOutcome =
  "applied" | "conflict" | "not_found" | "denied" | "exists" | "masked" | "invalid" | "failed";

export interface DiagnosticsChangePreview {
  requestId: string;
  /** `applied` means the change would apply as shown; any other outcome is why it would not. */
  outcome: DiagnosticsChangeOutcome;
  hunks: DiagnosticsChangeHunk[];
  /** Size in bytes of the file the change replaces, deletes or moves; the new size for a create. */
  size: number;
  backup: "kept" | "too_large" | "none";
}

export interface DiagnosticsChangeRequest {
  intentId: string;
  change: DiagnosticsChange;
}

export interface DiagnosticsChangeResult {
  intentId: string;
  outcome: DiagnosticsChangeOutcome;
  sha256?: string;
  backupId?: string;
}

export interface DiagnosticsLogResult {
  lines: string[];
  truncated: boolean;
  capturedAt: string;
}

export interface DiagnosticsFilesResult {
  path: string;
  entries: DiagnosticsFileEntry[];
  nextCursor: string | null;
}

/** Bounded live evidence about one provider contract; never part of a certified plan hash. */
export interface ProviderHealth {
  capability: ProviderCapabilityId;
  state: ProviderResolutionState;
  selectedPlugin?: string;
  reportedVersion?: string;
  /** Twelve lowercase hex characters; complete provider digests never enter diagnostics. */
  fingerprint?: string;
  probedAt: string;
  recommendedPlugin: string;
  recommendedVersion: string;
  affectedModules?: string[];
  reason?: string;
}

/** Informational only: the handshake credential already settled who the plugin is. */
export interface LinkHello {
  pluginVersion: string;
  pluginTarget?: string;
  extensionRuntimeAbi?: number;
  /** As Paper reports it, e.g. `26.2`. */
  minecraftVersion: string;
  serverBrand: string;
  /** Online players at connect time. Advisory, never authoritative. */
  onlinePlayers: number;
  runtimeCapabilities?: string[];
  moduleHealth?: {
    planHash?: string;
    desired: number;
    loaded: string[];
    failed: Record<string, string>;
    quarantined: Record<string, string>;
    providers?: ProviderHealth[];
    bedrock?: BedrockRuntimeStatus;
  };
}

export interface LinkPluginUpdate {
  targetId: string;
  target: string;
  minecraftVersion: string;
  available: boolean;
  latestVersion: string;
  /** Emphasizes the messaging only; never forces an apply. */
  mandatory: boolean;
  jarUrl: string;
  jarSha256: string;
  changelog: string | null;
}

export interface PluginUpdateNotice {
  pluginUpdate?: LinkPluginUpdate;
  /** Dependency pins for THIS server's plugin × Minecraft — S3 keys, not URLs. */
  dependencies?: PluginDependency[];
  modules?: PluginModuleRelease[];
  modulePlan?: ServerModulePlan;
  bedrock?: BedrockPlanStatus;
}

export interface DeploymentAvailableNotice {
  available: true;
  deliveryId: string;
  acquiredDeploymentId: string;
  runtimeSnapshotContentHash: string;
  protocolVersion: number;
  runtimeEnvelopePath: string;
  runtimeEnvelopeSizeBytes: number;
  assetEnvelopeCount: number;
  assetEnvelopeRefs: Array<{
    hash: string;
    mediaType: string;
    sizeBytes: number;
    logicalPath?: string;
    envelopePath: string;
  }>;
  requestedAt: string;
}

export interface DeploymentAck {
  deliveryId: string;
  runtimeSnapshotContentHash: string;
  reasonCode?: string;
  message?: string;
}

export interface LinkReady extends PluginUpdateNotice {
  /** Durable current runtime session; extension reports must bind this identity. */
  sessionId: string;
  serverId: string;
  serverName: string;
  connectedAt: string;
  heartbeatIntervalSeconds: number;
  deployment?: DeploymentAvailableNotice;
}

export interface LinkHeartbeat {
  onlinePlayers: number;
  /** Paper's rolling 1-minute TPS, when available. */
  tps?: number;
  heapUsedMb?: number;
  heapMaxMb?: number;
  moduleHealth?: Exclude<LinkHello["moduleHealth"], undefined>;
}

export interface LinkHeartbeatAck {
  /** Engine clock, ISO-8601. */
  at: string;
}

export interface LinkError {
  code: string;
  message: string;
}

/** Presence, not telemetry: held only in the volatile session registry and never persisted. */
export interface PlayerPosition {
  name: string;
  world: string;
  x: number;
  z: number;
  yaw?: number;
  /** Stable uuid; version 4 = online-mode, 3 = offline-mode. */
  uuid?: string;
  y?: number;
  /** Current health in half-heart units (0…maxHealth). */
  health?: number;
  maxHealth?: number;
  /** Armour points (0…20). */
  armor?: number;
  /** Chestplate item key (e.g. `diamond_chestplate`) of the strongest armour material worn in any slot; absent when nothing is worn. */
  chestplate?: string;
  gamemode?: ServerGameMode;
  /** Round-trip latency in ms (`Player#getPing`). */
  ping?: number;
  /** Food level, 0…20. */
  foodLevel?: number;
  xpLevel?: number;
  flying?: boolean;
  sneaking?: boolean;
  /** Whether the player stands on a block (client-reported). */
  onGround?: boolean;
  op?: boolean;
  muted?: boolean;
}

export interface PlayerPositions {
  players: PlayerPosition[];
}

export interface LivePlayerSummary {
  key: string;
  name: string;
  uuid?: string;
  world: string;
  health?: number;
  maxHealth?: number;
  armor?: number;
  gamemode?: ServerGameMode;
  ping?: number;
}

export interface LivePlayerRoster {
  items: LivePlayerSummary[];
  limit: number;
  offset: number;
  total: number;
  onlineTotal: number;
  snapshotState: "pending" | "ready" | "unavailable";
}

export interface LivePlayerDetail {
  player: PlayerPosition | null;
  snapshotState: "pending" | "ready" | "unavailable";
}

export interface NpcPosition {
  /** The authored marker `key` this live entity was spawned from, when known — correlation only. */
  key?: string;
  name: string;
  world: string;
  x: number;
  z: number;
  y?: number;
  yaw?: number;
  skin?: string;
  health?: number;
  maxHealth?: number;
  armor?: number;
  chestplate?: string;
}

export interface NpcPositions {
  npcs: NpcPosition[];
}

/** engine → plugin: the reply carries the same `requestId`; an offline player yields empty slots. */
export interface PlayerInventoryRequest {
  uuid: string;
  requestId: string;
}

export interface InventoryItemMeta {
  displayName?: string;
  /** Enchantment id → level (e.g. `minecraft:sharpness` → 5). */
  enchants?: Record<string, number>;
  /** Damage taken, in durability points (`Damageable#getDamage`); 0 = pristine. */
  damage?: number;
  maxDurability?: number;
}

/** One occupied slot in a player's bag or an equipment slot. Empty slots are simply absent. */
export interface InventoryItem {
  /** 0…35 for the bag (hotbar first); ignored for the six equipment entries. */
  slot: number;
  key: string;
  /** The active Theatron Resource Key when this stack is a Custom Item. */
  customKey?: string;
  amount: number;
  meta?: InventoryItemMeta;
}

export interface PlayerEquipment {
  hand: InventoryItem | null;
  offhand: InventoryItem | null;
  head: InventoryItem | null;
  chest: InventoryItem | null;
  legs: InventoryItem | null;
  feet: InventoryItem | null;
}

/**
 * plugin → engine: one player's live inventory, never persisted. `slots` is the 36-slot storage
 * (hotbar first, 0…8), sparse; `heldSlot` is the held hotbar index; `equip` is the worn set.
 */
export interface PlayerInventory {
  uuid: string;
  requestId: string;
  slots: InventoryItem[];
  heldSlot: number;
  equip: PlayerEquipment;
  online: boolean;
}

export interface PlayerKick {
  intentId: string;
  uuid: string;
  reason?: string;
}

export interface PlayerBan {
  intentId: string;
  uuid: string;
  reason?: string;
}

/** `muted:false` lifts an existing mute. */
export interface PlayerMute {
  intentId: string;
  uuid: string;
  muted: boolean;
  reason?: string;
}

export interface PlayerGamemode {
  intentId: string;
  uuid: string;
  mode: ServerGameMode;
}

export interface PlayerPermissionRoleAction {
  intentId: string;
  uuid: string;
  roleId: string;
}
export interface PlayerPermissionTrackAction {
  intentId: string;
  uuid: string;
  trackId: string;
}

/** `y` is omitted: the plugin keeps the player's current height. */
export interface PlayerTeleport {
  intentId: string;
  uuid: string;
  world: string;
  x: number;
  z: number;
}

/** `ok:false` carries `error`. */
export interface PlayerModerateResult {
  intentId: string;
  ok: boolean;
  error?: string;
  outcome?: string;
  from?: string;
  to?: string;
}

export interface MapRenderWorldIntent {
  intentId: string;
  worldKey: string;
}

export interface MapRenderingPolicyIntent {
  intentId: string;
}

export type MapRenderResult = PlayerModerateResult;

/** The plugin's active deployment is the authority; no namespace travels. */
export interface StoryVariablesReset {
  intentId: string;
  /** Absent = every Variable of the active namespace, plus its Quest completions. */
  variableKey?: string;
}

export const STORY_VARIABLES_RESET_ERRORS = [
  "no_active_namespace",
  "unknown_variable",
  "rewards_in_flight",
  "story_state_unavailable",
  "failed",
] as const;

export type StoryVariablesResetError = (typeof STORY_VARIABLES_RESET_ERRORS)[number];

export interface StoryVariablesResetOutcome {
  storyNamespace: string;
  /** `null` when every Variable was reset. */
  variableKey: string | null;
  clearedValues: number;
  clearedCompletions: number;
}

export interface StoryVariablesResetResult {
  intentId: string;
  ok: boolean;
  error?: StoryVariablesResetError;
  outcome?: StoryVariablesResetOutcome;
}

export interface PlayerHead {
  bytes: string;
  contentType: string;
}

/** A screen pixel maps to exactly one `(X, Z)` block, with no skew and no dependence on height. */
export type MapProjection = "top-down-ortho";

export const WORLD_LIFECYCLES = ["LOADED", "UNLOADED", "UNKNOWN"] as const;
export type WorldLifecycle = (typeof WORLD_LIFECYCLES)[number];

export const MAP_VIEW_AVAILABILITIES = ["LIVE", "CACHED", "UNAVAILABLE", "UNKNOWN"] as const;
export type MapViewAvailability = (typeof MAP_VIEW_AVAILABILITIES)[number];

export const MAP_TILE_COVERAGES = ["EMPTY", "PARTIAL"] as const;
export type MapTileCoverage = (typeof MAP_TILE_COVERAGES)[number];

export const MAP_RENDER_JOB_STATES = ["IDLE", "RUNNING", "UNKNOWN"] as const;
export type MapRenderJobState = (typeof MAP_RENDER_JOB_STATES)[number];

export const MAP_RENDERING_POLICIES = ["ACTIVE", "PAUSED", "UNKNOWN"] as const;
export type MapRenderingPolicy = (typeof MAP_RENDERING_POLICIES)[number];

export const MAP_RENDER_CAPABILITIES = ["FULL_RENDER_START", "FULL_RENDER_RESUME", "WORLD_RENDER_CANCEL"] as const;
export type MapRenderCapability = (typeof MAP_RENDER_CAPABILITIES)[number];

export const MAP_RENDERING_POLICY_CAPABILITIES = ["RENDERING_PAUSE", "RENDERING_RESUME"] as const;
export type MapRenderingPolicyCapability = (typeof MAP_RENDERING_POLICY_CAPABILITIES)[number];

export interface ServerWorldCatalogEntry {
  /** Exact, case-sensitive canonical Bukkit world name, scoped by Logical Server. */
  worldKey: string;
  /** Display metadata only; never a binding key. */
  displayName: string;
  lifecycle: WorldLifecycle;
  mapAvailability: MapViewAvailability;
  tileCoverage: MapTileCoverage;
  renderJob: MapRenderJobState;
  renderCapabilities: MapRenderCapability[];
  /** Bukkit world spawn, captured on the server main thread. Initial viewport authority. */
  spawnX?: number;
  spawnZ?: number;
}

export interface WorldCatalog {
  worlds: ServerWorldCatalogEntry[];
  renderingPolicy: MapRenderingPolicy;
  renderingPolicyCapabilities: MapRenderingPolicyCapability[];
}

export interface MapManifest {
  worldKey: string;
  projection: MapProjection;
  tileSizePx: number;
  /** World blocks a native (level 0) tile spans per side. A level-`L` tile spans `blocksPerTile · 2^L`. */
  blocksPerTile: number;
  imageFormat: string;
  /** Zoom-out levels present, ascending, `0` = native (finest). */
  levels: number[];
  worldMinX: number;
  worldMinZ: number;
  worldMaxX: number;
  worldMaxZ: number;
}

/** `level/tx/ty` is an opaque identity: place the tile by its `worldMin…`/`worldMax…` corners. */
export interface MapTile {
  worldKey: string;
  level: number;
  tx: number;
  ty: number;
  worldMinX: number;
  worldMinZ: number;
  worldMaxX: number;
  worldMaxZ: number;
  /** Changes whenever the tile's pixels change. */
  rev: number;
  /** The tile image, base64-encoded, WITHOUT a `data:` prefix. Encoded per {@link MapManifest.imageFormat}. */
  bytes: string;
}

export interface MapViewportRequest {
  clientId: string;
  requestId: string;
  generation: number;
  worldKey: string;
  worldMinX: number;
  worldMinZ: number;
  worldMaxX: number;
  worldMaxZ: number;
  viewportWidthPx: number;
  viewportHeightPx: number;
}

export interface MapViewportStart {
  clientId: string;
  requestId: string;
  generation: number;
  worldKey: string;
  expectedTiles: number;
  manifest: MapManifest;
}

export interface MapViewportTileChunk {
  clientId: string;
  requestId: string;
  generation: number;
  index: number;
  tile: MapTile;
}

export interface MapViewportComplete {
  clientId: string;
  requestId: string;
  generation: number;
  worldKey: string;
  expectedTiles: number;
}

export interface MapViewportRejected {
  clientId: string;
  requestId: string;
  generation: number;
  worldKey: string;
  reason?: string;
}

export type MapViewportStatus = "pending" | "ready" | "unavailable" | "unsupported" | "expired" | "rejected";

/** Atomic HTTP view: complete terrain bytes are exposed exactly once after snapshot completion. */
export interface MapViewportView {
  status: MapViewportStatus;
  clientId: string;
  requestId: string;
  generation: number;
  manifest: MapManifest | null;
  tiles: MapTile[];
}

export interface RegionCatalogVertex {
  x: number;
  z: number;
}
export type RegionCatalogType = "polygon" | "cuboid" | "global";
export type RegionCatalogOwnership = "managed" | "external";
export interface RegionCatalogFlag {
  type: string;
  value: string;
}
export interface RegionCatalogItem {
  providerId: string;
  authoredKey?: string;
  drifted?: boolean;
  world: string;
  type: RegionCatalogType;
  ownership: RegionCatalogOwnership;
  vertices: RegionCatalogVertex[];
  minimumY: number | null;
  maximumY: number | null;
  fullHeight: boolean;
  priority: number;
  parentId: string | null;
  owners: string[];
  members: string[];
  groups: string[];
  flags: Record<string, RegionCatalogFlag>;
  policy?: RegionPolicy;
  revision: string;
}
export interface RegionCatalogSnapshot {
  requestId: string;
  world: string;
  revision: string;
  regions: RegionCatalogItem[];
  warnings: string[];
  observedAt: string;
}
export interface RegionCatalogUnavailable {
  requestId: string;
  world: string;
  reason: string;
}

export interface RegionCatalogNotModified {
  requestId: string;
  world: string;
  revision: string;
}
export interface RegionCatalogView {
  status: "pending" | "live" | "unavailable" | "unsupported";
  snapshot: RegionCatalogSnapshot | null;
  reason: string | null;
}

/** Application range 4000–4999 (RFC 6455); each code says whether the plugin may retry. */
export const GatewayCloseCode = {
  /** No credential, or one that does not verify. Retryable — the plugin renews its token. */
  UNAUTHORIZED: 4001,
  /** `v` is not understood by this engine. Terminal — the operator must update the jar. */
  PROTOCOL_VERSION_MISMATCH: 4002,
  /** The credential is good but the server row is deactivated. Terminal until re-enabled. */
  SERVER_INACTIVE: 4003,
  /** A newer connection for the same server took over. Terminal for the OLD socket only. */
  SUPERSEDED: 4004,
  /** A frame was malformed or arrived out of order. Retryable — it may be a transient bug. */
  PROTOCOL_ERROR: 4005,
  /** No heartbeat within the deadline. Retryable — this is what a dead network looks like. */
  HEARTBEAT_TIMEOUT: 4006,
  /** The engine is shutting down. Retryable, and the reason backoff needs jitter. */
  GOING_AWAY: 4007,
  /** The plugin lacks a required runtime capability. Terminal — the operator must update. */
  REQUIRED_UPDATE: 4008,
} as const;

export type GatewayCloseCode = (typeof GatewayCloseCode)[keyof typeof GatewayCloseCode];

/**
 * Close codes a plugin must not retry. `UNAUTHORIZED` is excluded: it usually means an expired
 * token, which the plugin renews itself. `SUPERSEDED` is excluded: retry it slowly, or two
 * processes sharing a credential reconnect in an endless loop.
 */
export const GATEWAY_TERMINAL_CLOSE_CODES: readonly number[] = [
  GatewayCloseCode.PROTOCOL_VERSION_MISMATCH,
  GatewayCloseCode.SERVER_INACTIVE,
  GatewayCloseCode.REQUIRED_UPDATE,
];

/** `never-connected` means no session ever; `offline` means it linked before. */
export type ServerLinkStatus = "online" | "offline" | "never-connected";

export interface ServerLinkRow extends ServerLinkState {
  serverId: string;
  serverName: string;
}

export const ENROLLMENT_TOKEN_TTL_MS = 15 * 60_000;

export type EnrollmentFailureReason = "expired" | "revoked" | "used";

export interface ServerFirstLink {
  token: "pending" | "consumed" | "expired" | "revoked" | "none";
  /** The last refused attempt; cleared by a successful enrollment. */
  lastFailure: { reason: EnrollmentFailureReason; at: string } | null;
  /** ISO-8601 of the first session ever; never moves once set. */
  firstLinkedAt: string | null;
  modules: { desired: number; loaded: number } | null;
}

export interface ServerLinkState {
  status: ServerLinkStatus;
  /** Present only on `GET /api/tenants/server-links/:serverId`. */
  firstLink?: ServerFirstLink;
  /** Opaque identity of the socket serving this link; only while online, changes when a newer socket replaces it. */
  liveConnectionToken: string | null;
  /** ISO-8601. `null` exactly when `status` is `never-connected`. */
  lastSeenAt: string | null;
  /** From the last `link.hello`. `null` until a first successful link. */
  pluginVersion: string | null;
  pluginTarget: string | null;
  /** Reported at link time. `null` until a first successful link. */
  minecraftVersion: string | null;

  /** From the last heartbeat of an open session. `null` when not online or not yet reported, never a stale count. */
  onlinePlayers: number | null;
  tps: number | null;
  /** True only for a live link whose hello declared {@link PROTECTED_RUNTIME_CAPABILITY}. */
  supportsProtectedRuntime: boolean;
  supportsMapViewport: boolean;
  moduleHealth: LinkHello["moduleHealth"] | null;
  /** Desired Bedrock Support state, independent of the link; `unavailable` when no certified Provider Set exists. */
  bedrock?: BedrockPlanStatus;
}
