/**
 * The link contract — the wire format between the Theatron plugin and the engine's
 * `/gateway` endpoint (ADR-0010: the plugin dials out, the engine never dials in).
 *
 * ## This file has a twin in Java
 *
 * `apps/plugin/core/src/main/java/com/apeyron/theatron/plugin/link/Frames.java` hand-mirrors
 * these shapes, because the plugin is Java and this package is TypeScript. Hand-written
 * DTOs in two languages drift silently — the product vision names that as an anti-pattern
 * — so the drift is made *loud* instead of prevented: every frame carries `v`, and a
 * receiver that does not recognise `v` refuses the connection outright rather than
 * parsing a shape it does not understand. Generation is decided in sprint 02, when the
 * package manifest doubles the contract surface (sprint 01 "Out of scope").
 *
 * **Change either side and you must change the other, and bump `v`.**
 *
 * ## Why plain WebSocket and not socket.io
 *
 * The engine already speaks socket.io on the legacy `/servers` namespace. Pointing the
 * plugin at it would mean shipping a socket.io Java client — okhttp plus a JSON library,
 * shaded into a jar that is otherwise dependency-free. A plain WebSocket is spoken by
 * `java.net.http.WebSocket`, which is in the JDK the plugin already requires. Zero
 * dependencies is not tidiness here: every megabyte and every shaded package is a thing
 * that can collide with another plugin on the same server.
 */

import type { RegionPolicy } from "./region-policy";

import type { ServerGameMode } from "./server-rules";
import type { PluginDependency, PluginModuleRelease } from "./plugin-releases";

/**
 * The protocol version carried in every frame's `v`.
 *
 * Bump this for ANY change to a frame's shape that an old peer could misread. Both sides
 * refuse a frame whose `v` they do not know (close code
 * {@link GatewayCloseCode.PROTOCOL_VERSION_MISMATCH}) — a refusal an operator can act on,
 * where a silent misparse is a bug someone debugs for a day.
 */
export const GATEWAY_PROTOCOL_VERSION = 2;

/**
 * How often the engine asks a plugin to heartbeat, and how long it waits before deciding
 * the link is dead.
 *
 * The deadline is 3× the interval, not 1×. A Minecraft server pauses: a chunk-generation
 * spike, a world save, a garbage collection on a 16 GB heap. Cutting a link because one
 * heartbeat was late would make Theatron look unreliable during exactly the moments an
 * operator is already annoyed at their server — and reconnects are not free, since each
 * one writes a `server_sessions` row.
 */
export const HEARTBEAT_INTERVAL_SECONDS = 30;
export const HEARTBEAT_DEADLINE_MS = HEARTBEAT_INTERVAL_SECONDS * 3 * 1000;

/** The path the plugin dials. Kept here so engine and plugin cannot disagree about it. */
export const GATEWAY_PATH = "/gateway";

/**
 * The envelope every frame rides in, in both directions.
 *
 * `id` correlates a reply to its request; a frame that is not a reply still carries one,
 * so logs on both ends can be joined. `ts` is the SENDER's clock in ISO-8601 and is for
 * diagnostics only — nothing authorizes or expires on it, because a Minecraft server's
 * clock is not ours to trust.
 */
export interface GatewayFrame<T = unknown> {
  v: number;
  id: string;
  type: GatewayFrameType;
  ts: string;
  payload: T;
}

/**
 * Frame types. `link.*` is the connection lifecycle; runtime application now flows through sealed
 * deployment frames rather than direct world-deploy frames.
 *
 * ## Adding a frame type does NOT bump `v`
 *
 * `v` guards against a peer MISREADING a shape it thinks it knows. A type it has never
 * heard of is a different problem with a different answer: both ends ignore it (the plugin
 * at `LinkClient.handle`'s `default` branch). Bumping `v` for every additive frame would take
 * already-installed servers offline for features they do not use.
 */
export const GATEWAY_FRAME_TYPES = [
  /** plugin → engine, first frame after the socket opens. Payload: {@link LinkHello}. */
  "link.hello",
  /** engine → plugin, the link is established. Payload: {@link LinkReady}. */
  "link.ready",
  /**
   * engine → plugin, a release was published that this server should stage (sprint 20,
   * ADR-0039). Pushed down the already-open link — TARGETED, never a broadcast. Payload:
   * {@link PluginUpdateNotice}. Additive: an old jar drops the unknown type, so
   * adding this frame did not require a protocol bump (see below).
   */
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
  /** plugin → engine, runtime-owned property and registry catalog (ADR-0057). */
  "content.capabilities",
  /** engine → NPC provider module, request its live capability/property catalog. */
  "npc.capabilities.request",
  /** NPC provider module → engine, runtime-owned capability/property catalog (ADR-0058). */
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
  /** Legacy one-frame response retained during the protocol cutover. */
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
  /** engine → Diagnostics module, apply one approved Server File Change Intent (ADR-0130). Payload: {@link DiagnosticsChangeRequest}. */
  "diagnostics.change.request",
  /** Diagnostics module → engine, the outcome of one Server File Change Intent. Payload: {@link DiagnosticsChangeResult}. */
  "diagnostics.change.result",
  /** engine → plugin, disconnect a player now. A moderation intent (ADR-0033). Payload: {@link PlayerKick}. */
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
  /** engine → plugin, teleport a player to a map-picked point. A control intent (ADR-0011). Payload: {@link PlayerTeleport}. */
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
  /** engine → plugin, reset live Story State of the active namespace (ADR-0132). Payload: {@link StoryVariablesReset}. */
  "story.variables.reset",
  /** plugin → engine, the outcome of a Story State reset — settles its Intent. Payload: {@link StoryVariablesResetResult}. */
  "story.variables.reset.result",
] as const;

export type GatewayFrameType = (typeof GATEWAY_FRAME_TYPES)[number];

export const PROTECTED_RUNTIME_CAPABILITY = "theatron:protected-runtime.v1";
/** Kernel graph materializer support; installed extension closure is qualified separately. */
export { EXTENSION_GRAPH_RUNTIME_CAPABILITY } from "./extensions/graph-publication";
/** Local-checkout runtime authority request; the Engine authorizes it only on a development loopback link. */
export const LOCAL_DEVELOPMENT_CAPABILITY = "theatron:local-development.v1";
/** Additive live-map contract: bounded viewport requests over the plugin-held link. */
export const MAP_VIEWPORT_CAPABILITY = "theatron:map.viewport.v1";
/** Additive selected-world live Region catalog contract. */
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

/** Plugin module id that answers the `diagnostics.*` frames (ADR-0129). */
export const DIAGNOSTICS_MODULE_ID = "diagnostics";

/** Link capability a kernel declares when its Diagnostics Module can read contents and apply changes (ADR-0130). */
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
  | "applied"
  | "conflict"
  | "not_found"
  | "denied"
  | "exists"
  | "masked"
  | "invalid"
  | "failed";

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
  capability: import("./plugin-releases").ProviderCapabilityId;
  state: import("./plugin-releases").ProviderResolutionState;
  selectedPlugin?: string;
  reportedVersion?: string;
  /** Twelve lowercase hex characters; complete provider digests never enter diagnostics. */
  fingerprint?: string;
  probedAt: string;
  recommendedPlugin: string;
  recommendedVersion: string;
  /** Runtime Modules unavailable when this shared provider contract cannot be used. */
  affectedModules?: string[];
  reason?: string;
}

/**
 * What the plugin says about itself on connect. None of it is authorization — the
 * credential in the handshake already settled who this is. It is what the dashboard
 * shows an operator, and what a support conversation starts from.
 */
export interface LinkHello {
  /** The plugin jar's own version, e.g. `0.1.0-build.42`. */
  pluginVersion: string;
  /** Exact build lane embedded at build time. Omitted by pre-cutover kernels. */
  pluginTarget?: string;
  /**
   * The extension runtime ABI this plugin loads jars for. Omitted by plugins older than the
   * field, which the engine reads as the last ABI before it existed.
   */
  extensionRuntimeAbi?: number;
  /** What Paper reports, e.g. `26.2`. Free-form: Minecraft's versioning has changed once. */
  minecraftVersion: string;
  /** Paper's server brand string, for the same diagnostic reason. */
  serverBrand: string;
  /** Online players at connect time. Advisory, never authoritative — vision invariant 4. */
  onlinePlayers: number;
  /**
   * Additive rollout capabilities declared by the authenticated installation. Omitted by
   * legacy jars; present capabilities let the engine choose newer delivery paths without a
   * protocol bump.
   */
  runtimeCapabilities?: string[];
  moduleHealth?: {
    planHash?: string;
    desired: number;
    loaded: string[];
    failed: Record<string, string>;
    quarantined: Record<string, string>;
    /** Volatile provider observations, omitted by kernels predating provider capabilities. */
    providers?: ProviderHealth[];
    /** Reported by the `bedrock` module while it is loaded (ADR-0147). */
    bedrock?: import("./bedrock").BedrockRuntimeStatus;
  };
}

/**
 * The newest compatible plugin build the engine resolved for a server, carried on
 * {@link LinkReady} and on the {@link PluginUpdateNotice} push (sprint 20, ADR-0039).
 *
 * The jar stays on the PUBLIC mirror (ADR-0038): `jarUrl` is a plain public URL and the
 * plugin's only authenticity check is `jarSha256`, which arrives over the authenticated
 * link. `available` is the semver comparison against the server's installed version — a
 * present-but-not-newer build is still described (so the dashboard can say "up to date")
 * with `available: false`.
 */
export interface LinkPluginUpdate {
  targetId: string;
  target: string;
  minecraftVersion: string;
  /** `semverGreater(latestVersion, installed pluginVersion)`. */
  available: boolean;
  latestVersion: string;
  /** A build the operator should not skip — firms the messaging only (no forced apply). */
  mandatory: boolean;
  /** PUBLIC S3 url (ADR-0038 unchanged), verified by {@link jarSha256}. */
  jarUrl: string;
  jarSha256: string;
  changelog: string | null;
}

/**
 * The additive fields the engine puts on {@link LinkReady} and pushes via `plugin.update`
 * (sprint 20). Both are OPTIONAL: absent means "no compatible build resolved for this
 * server's Minecraft version" (the plugin treats absence as "no info" and stays silent), so
 * peers that never read them are unaffected, so additive fields do not require a protocol bump.
 */
export interface PluginUpdateNotice {
  pluginUpdate?: LinkPluginUpdate;
  /** Dependency pins for THIS server's plugin × Minecraft — S3 keys, not urls (see PluginDependency). */
  dependencies?: PluginDependency[];
  /** Complete desired first-party module set for this release and Minecraft version. */
  modules?: PluginModuleRelease[];
  /** Exact desired runtime composition. A conflict intentionally omits the legacy artifact arrays. */
  modulePlan?: import("./plugin-releases").ServerModulePlan;
  /** Bedrock Support for this server (ADR-0147); absent from engines predating it. */
  bedrock?: import("./bedrock").BedrockPlanStatus;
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

/** The engine's acknowledgement. The plugin logs `serverName` so the console proves it linked to the right thing. */
export interface LinkReady extends PluginUpdateNotice {
  /** Durable current runtime session; extension reports must bind this identity. */
  sessionId: string;
  serverId: string;
  serverName: string;
  /** Server clock, ISO-8601. */
  connectedAt: string;
  /** How often the engine wants a `link.heartbeat`, in seconds. */
  heartbeatIntervalSeconds: number;
  deployment?: DeploymentAvailableNotice;
}

export interface LinkHeartbeat {
  onlinePlayers: number;
  /** Paper's rolling 1-minute TPS, when available. Presence and managed-runtime health input. */
  tps?: number;
  /** JVM heap currently used, in MiB. Additive; older plugins omit it. */
  heapUsedMb?: number;
  /** JVM maximum heap, in MiB. Additive; older plugins omit it. */
  heapMaxMb?: number;
  /** Fresh module lifecycle state; updates the hello snapshot after quarantine/reconciliation. */
  moduleHealth?: LinkHello["moduleHealth"];
}

export interface LinkHeartbeatAck {
  /** Engine clock, ISO-8601 — the plugin logs the skew when it is large. */
  at: string;
}

export interface LinkError {
  code: string;
  message: string;
}

// ---------------------------------------------------------------------------
// player.* — live presence positions (plugin → engine), for the operator's map.
// ---------------------------------------------------------------------------

/**
 * Where one online player is, in world coordinates. PRESENCE, NOT TELEMETRY — held only in the
 * volatile session registry (like {@link LinkSession.onlinePlayers}) and NEVER persisted: it is
 * gone the instant the socket closes, exactly like `status: online`. It exists so the operator's
 * map can show a live dot, not so anyone can track where a player has been.
 */
export interface PlayerPosition {
  /** In-game name. The map labels the dot with it, and it is the name-service head fallback. */
  name: string;
  /** Bukkit world the player is in. */
  world: string;
  x: number;
  z: number;
  /** Facing, degrees, when the plugin sends it — lets the map orient the dot. */
  yaw?: number;
  /**
   * The fields below are ADDITIVE (sprint 09, ADR-0030): a pre-sprint-09 jar sends none of
   * them, and the map degrades gracefully (a dot with no face, no bar). No `PROTOCOL_VERSION`
   * bump — the additions are backward-tolerated.
   */
  /** Stable uuid — the primary head-avatar key (rename-proof; version-4 = online, 3 = offline). */
  uuid?: string;
  /** Height. Cosmetic on a top-down map; carried for completeness. */
  y?: number;
  /** Current health in half-heart units (0…maxHealth). */
  health?: number;
  /** Max health — attributes/absorption can exceed 20, so the web draws a correct proportional bar. */
  maxHealth?: number;
  /** Armour points (0…20). */
  armor?: number;
  /**
   * The map's armour icon: a chestplate item key (e.g. `diamond_chestplate`) for the STRONGEST
   * material worn across all four armour slots, or absent when nothing is worn. Always a chestplate
   * (the shape is the "this is armour" legend, not the actual chest slot), so it shows whenever the
   * entity has any armour on — boots-and-helmet included — and its material tracks the best piece.
   * The plugin derives it (`ArmorIcon`); the web has only this one field, never the four slots.
   */
  chestplate?: string;
  /**
   * The fields below are the sprint 13 "Tier-1" widening for the moderation card — additive, cheap
   * main-thread getters read on the SAME 2 s positions loop (no new loop, ADR-0012). Presence, like
   * everything else here: relayed, never persisted (ADR-0030). A pre-sprint-13 jar sends none; the
   * card just omits the row. No `PROTOCOL_VERSION` bump — additive fields old peers ignore.
   */
  /** Current game mode — spotting a Creative-mode abuser is the first thing an operator wants. */
  gamemode?: ServerGameMode;
  /** Round-trip latency in ms (`Player#getPing`). */
  ping?: number;
  /** Food level, 0…20. */
  foodLevel?: number;
  /** Experience level (`Player#getLevel`). */
  xpLevel?: number;
  /** Flying right now — a classic cheat signal on a survival server. */
  flying?: boolean;
  /** Sneaking right now. */
  sneaking?: boolean;
  /**
   * Whether the player stands on a block (client-reported). Sprint 185: the Studio NPC picker only
   * offers a player standing on ground, so an NPC is never placed in mid-air. Absent on a pre-185 jar.
   */
  onGround?: boolean;
  /** Whether the account is server-op. Mild authority disclosure; fine for an operator-only card. */
  op?: boolean;
  /**
   * Whether the player is currently muted, read from the plugin's own mute store. PRESENCE, not
   * state the engine owns (ADR-0033): the server is the source of truth, this is only relayed so the
   * moderation modal can show the right verb (mute vs unmute). Absent on a pre-mute jar.
   */
  muted?: boolean;
}

/** A plugin → engine snapshot of every online player's position. Sent on a short interval. */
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

/**
 * Where one LIVE (Citizens) NPC is right now — the sibling of {@link PlayerPosition} for spawned
 * characters that move (sprint 09, ADR-0030). PRESENCE on the same terms: volatile, never
 * persisted. It carries what the authored marker cannot — where the entity ACTUALLY is — plus a
 * `key` correlating it back to that marker, and the resolvable `skin` name for its head avatar.
 */
export interface NpcPosition {
  /** The authored marker `key` this live entity was spawned from, when known — correlation only. */
  key?: string;
  /** Display name. */
  name: string;
  world: string;
  x: number;
  z: number;
  y?: number;
  yaw?: number;
  /**
   * The NPC's skin NAME (Citizens `SkinTrait`), when it has one — the web resolves its head
   * through the avatar proxy by name, exactly like a player. Absent for a texture-only or
   * default skin, which the web then draws as a plain dot.
   */
  skin?: string;
  /** Current health of the spawned entity, half-heart units. Absent → no health bar drawn. */
  health?: number;
  /** Max health, so the web draws a correct proportional bar. */
  maxHealth?: number;
  /** Armour points (0…20) from the NPC's equipment. */
  armor?: number;
  /**
   * The map's armour icon: a chestplate item key (e.g. `diamond_chestplate`) for the STRONGEST
   * material worn across all four armour slots, or absent when nothing is worn. Always a chestplate
   * (the shape is the "this is armour" legend, not the actual chest slot), so it shows whenever the
   * entity has any armour on — boots-and-helmet included — and its material tracks the best piece.
   * The plugin derives it (`ArmorIcon`); the web has only this one field, never the four slots.
   */
  chestplate?: string;
}

/** A plugin → engine snapshot of every live NPC's position. Sent on the same interval as players. */
export interface NpcPositions {
  npcs: NpcPosition[];
}

// ---------------------------------------------------------------------------
// player.inventory.* — one player's live bag, pulled ON DEMAND (sprint 13)
// ---------------------------------------------------------------------------

/**
 * engine → plugin: fetch ONE online player's inventory now. Sent when the operator opens the
 * moderation modal — never on the position broadcast, which stays scalar (ADR-0012). The plugin
 * replies with a {@link PlayerInventory} carrying the same `requestId`, so two panels open on two
 * players cannot cross wires. If the player is offline the plugin replies with empty slots.
 */
export interface PlayerInventoryRequest {
  /** The player to read. */
  uuid: string;
  /** Correlates the reply; the panel matches on `uuid` + this. */
  requestId: string;
}

/**
 * Optional per-item detail. Absent for a plain stack; present when the item is enchanted, damaged,
 * or renamed. Kept optional so an old jar simply omits it and the grid shows material + amount.
 */
export interface InventoryItemMeta {
  /** A custom display name, when the item has one. */
  displayName?: string;
  /** Enchantment id → level (e.g. `minecraft:sharpness` → 5). */
  enchants?: Record<string, number>;
  /** Damage taken, in durability points (`Damageable#getDamage`); 0 = pristine. */
  damage?: number;
  /** The item type's max durability, so the web draws a correct proportional bar. */
  maxDurability?: number;
}

/** One occupied slot in a player's bag or an equipment slot. Empty slots are simply absent. */
export interface InventoryItem {
  /** 0…35 for the bag (hotbar first); ignored for the six equipment entries. */
  slot: number;
  /** The item's registry key, e.g. `minecraft:diamond_sword`. */
  key: string;
  /** The active Theatron Resource Key when this stack is a Custom Item. */
  customKey?: string;
  amount: number;
  meta?: InventoryItemMeta;
}

/** The six worn slots, each an item or `null` when empty. Mirrors the web's `EQUIP_SLOTS`. */
export interface PlayerEquipment {
  hand: InventoryItem | null;
  offhand: InventoryItem | null;
  head: InventoryItem | null;
  chest: InventoryItem | null;
  legs: InventoryItem | null;
  feet: InventoryItem | null;
}

/**
 * plugin → engine: one player's live inventory. Relayed into the volatile registry and read by the
 * web via `GET …/server-links/:id/inventory/:uuid` — never persisted (ADR-0030). `slots` is the
 * 36-slot storage (hotbar first, 0…8), sparse (empty slots omitted); `heldSlot` is the hotbar index
 * the player is holding; `equip` is the worn set.
 */
export interface PlayerInventory {
  uuid: string;
  requestId: string;
  slots: InventoryItem[];
  heldSlot: number;
  equip: PlayerEquipment;
  /** Whether the player was online when read; false → the modal shows "offline", empty slots. */
  online: boolean;
}

// ---------------------------------------------------------------------------
// player.kick / ban / mute / gamemode — moderation intents (ADR-0033)
// ---------------------------------------------------------------------------
//
// Each carries the `intentId` of its audit-ledger row, so the plugin's `player.moderate.result`
// can settle exactly that row. The Minecraft server is the source of truth for ban/mute STATE
// (ADR-0033): a ban lands in the server's own ban list, a mute in the plugin — the engine persists
// only the action, never the state. Dispatched over `DISPATCH_BUS` down the plugin-held socket.

/** engine → plugin: disconnect a player now. */
export interface PlayerKick {
  intentId: string;
  uuid: string;
  /** Shown to the player on disconnect; the plugin supplies a default when absent. */
  reason?: string;
}

/** engine → plugin: ban a player (permanent; tempban is out for v1) and disconnect them. */
export interface PlayerBan {
  intentId: string;
  uuid: string;
  reason?: string;
}

/** engine → plugin: mute or unmute a player. A toggle — `muted:false` lifts an existing mute. */
export interface PlayerMute {
  intentId: string;
  uuid: string;
  muted: boolean;
  reason?: string;
}

/** engine → plugin: set a player's game mode. */
export interface PlayerGamemode {
  intentId: string;
  uuid: string;
  mode: ServerGameMode;
}

export interface PlayerPermissionRoleAction { intentId: string; uuid: string; roleId: string; }
export interface PlayerPermissionTrackAction { intentId: string; uuid: string; trackId: string; }

/**
 * engine → plugin: teleport a player to a point the operator picked on the world map.
 *
 * The map is top-down, so the operator supplies only `world` + `x`/`z`. `y` is OMITTED — the plugin
 * keeps the player's CURRENT height (a horizontal move) and applies the teleport with an async chunk
 * load, so it never probes a landing height on the main thread. Settled through the shared
 * {@link PlayerModerateResult} ack, like the moderation intents.
 */
export interface PlayerTeleport {
  intentId: string;
  uuid: string;
  world: string;
  x: number;
  z: number;
}

/**
 * plugin → engine: the outcome of one moderation intent — settles its audit-ledger row to
 * `acked` (`ok:true`) or `failed` (`ok:false` with `error`). The one inbound frame this feature
 * awaits; unlike `npc.result`, the engine acts on it.
 */
export interface PlayerModerateResult {
  intentId: string;
  ok: boolean;
  /** A short reason when `ok` is false, e.g. `player-offline`. */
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

/**
 * engine → plugin: reset the live Story State of the plugin's ACTIVE namespace (ADR-0132). No
 * namespace and no definitions travel: the plugin's active deployment is the authority.
 */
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

/** plugin → engine: settles a `story.variables.reset` Intent to `acked` (`ok:true`) or `failed`. */
export interface StoryVariablesResetResult {
  intentId: string;
  ok: boolean;
  error?: StoryVariablesResetError;
  outcome?: StoryVariablesResetOutcome;
}

/**
 * One resolved avatar head, as `GET …/server-links/:id/heads/:key` returns it. The engine PROXIES
 * an external skin service (Crafatar by uuid, mc-heads by name) so in-game uuids never leave for a
 * third-party host from the browser, and a strict CSP is not tripped by per-poll cross-host image
 * loads (ADR-0030). Base64 like a map tile, so it rides the same authenticated JSON fetch.
 */
export interface PlayerHead {
  /** base64-encoded image bytes. */
  bytes: string;
  /** MIME type of the bytes, e.g. `image/png`. */
  contentType: string;
}

// ---------------------------------------------------------------------------
// map.* — the world's TERRAIN, in Theatron's own tile format (ADR-0028).
// ---------------------------------------------------------------------------

/**
 * The one projection the editor can use: a straight-down orthographic view, where a screen
 * pixel maps to exactly one `(X, Z)` block with no skew and no dependence on height. It is a
 * closed set of one on purpose — isometric projections cannot align a node to a block, so a
 * provider that offers only those offers no usable `map` capability (ADR-0028 rule 3).
 */
export type MapProjection = "top-down-ortho";

export const WORLD_LIFECYCLES = ["LOADED", "UNLOADED", "UNKNOWN"] as const;
export type WorldLifecycle = (typeof WORLD_LIFECYCLES)[number];

export const MAP_VIEW_AVAILABILITIES = [
  "LIVE",
  "CACHED",
  "UNAVAILABLE",
  "UNKNOWN",
] as const;
export type MapViewAvailability = (typeof MAP_VIEW_AVAILABILITIES)[number];

export const MAP_TILE_COVERAGES = ["EMPTY", "PARTIAL"] as const;
export type MapTileCoverage = (typeof MAP_TILE_COVERAGES)[number];

export const MAP_RENDER_JOB_STATES = ["IDLE", "RUNNING", "UNKNOWN"] as const;
export type MapRenderJobState = (typeof MAP_RENDER_JOB_STATES)[number];

export const MAP_RENDERING_POLICIES = ["ACTIVE", "PAUSED", "UNKNOWN"] as const;
export type MapRenderingPolicy = (typeof MAP_RENDERING_POLICIES)[number];

export const MAP_RENDER_CAPABILITIES = [
  "FULL_RENDER_START",
  "FULL_RENDER_RESUME",
  "WORLD_RENDER_CANCEL",
] as const;
export type MapRenderCapability = (typeof MAP_RENDER_CAPABILITIES)[number];

export const MAP_RENDERING_POLICY_CAPABILITIES = [
  "RENDERING_PAUSE",
  "RENDERING_RESUME",
] as const;
export type MapRenderingPolicyCapability =
  (typeof MAP_RENDERING_POLICY_CAPABILITIES)[number];

/** One manager-agnostic Minecraft coordinate space and the current map-provider observations for it. */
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

/** Complete volatile snapshot. Rendering policy is provider-wide, not copied onto each world. */
export interface WorldCatalog {
  worlds: ServerWorldCatalogEntry[];
  renderingPolicy: MapRenderingPolicy;
  renderingPolicyCapabilities: MapRenderingPolicyCapability[];
}

/**
 * The world-map's PARAMETERS — everything the web needs to lay out a tile pyramid, and nothing
 * about any one tile. Computed by the plugin from whatever the provider reports, NEVER hardcoded.
 *
 * ## Why this exists, and why it names no provider
 *
 * The terrain is rendered by a third-party live-map plugin (Dynmap today) behind a capability
 * port. The engine and the web must never see that — we ship a new plugin per Minecraft version,
 * and a dependency that lags a Paper release must not be able to break the web (ADR-0028 rule 2).
 * So the plugin's adapter owns every provider detail and emits only this: a projection, a tile
 * size, a blocks-per-tile scale, the zoom levels that exist, and the world rectangle covered.
 *
 * It is PRESENCE, not a stored asset — like {@link PlayerPositions} it lives only in the engine's
 * volatile registry, is pushed outward by the plugin (the tiles stay authoritative on the
 * operator's disk), and is gone on a restart until the plugin re-syncs. No object storage.
 */
export interface MapManifest {
  /** Bukkit world these tiles render — the map only draws them over the matching world. */
  worldKey: string;
  projection: MapProjection;
  /** Pixel side of every tile image (square). */
  tileSizePx: number;
  /** World blocks a native (level 0) tile spans per side. A level-`L` tile spans `blocksPerTile · 2^L`. */
  blocksPerTile: number;
  /** Image encoding of every tile's bytes, e.g. `"jpg"` — passthrough from the provider. */
  imageFormat: string;
  /** Zoom-out levels present, ascending, `0` = native (finest). v1 may carry only `[0]`. */
  levels: number[];
  /** World AABB the map covers, in blocks — the web's pan/zoom extent. */
  worldMinX: number;
  worldMinZ: number;
  worldMaxX: number;
  worldMaxZ: number;
}

/**
 * One terrain tile, self-describing in WORLD coordinates.
 *
 * ## The web trusts the `worldMin…`/`worldMax…` corners, never `tx/ty`
 *
 * `level/tx/ty` is the tile's IDENTITY — the addressing the provider's adapter uses, and the key
 * the engine stores it under and the web caches it by. It is **opaque** to the engine and the web:
 * neither may derive a world coordinate from it, because the `tx/ty ↔ world` transform is a
 * provider detail that lives only in the plugin adapter (ADR-0028). Where the tile is DRAWN comes
 * from the `worldMin…`/`worldMax…` corners, which the adapter computed. Swap the provider and this shape is
 * unchanged.
 */
export interface MapTile {
  worldKey: string;
  /** Zoom-out level; `0` = native. */
  level: number;
  /** Opaque tile identity — see the note above. Not a world coordinate. */
  tx: number;
  ty: number;
  /** World rectangle this tile covers, in blocks. The ONLY spatial info the web trusts. */
  worldMinX: number;
  worldMinZ: number;
  worldMaxX: number;
  worldMaxZ: number;
  /**
   * Bumps whenever the tile's pixels change (the provider's render clock / content hash), so a
   * completed viewport can replace its terrain atomically with the newer bytes.
   */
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

/** Identifies a viewport the plugin could not serve. `reason` is diagnostic only. */
export interface MapViewportRejected {
  clientId: string;
  requestId: string;
  generation: number;
  worldKey: string;
  reason?: string;
}

export type MapViewportStatus =
  | "pending"
  | "ready"
  | "unavailable"
  | "unsupported"
  | "expired"
  | "rejected";

/** Atomic HTTP view: complete terrain bytes are exposed exactly once after snapshot completion. */
export interface MapViewportView {
  status: MapViewportStatus;
  clientId: string;
  requestId: string;
  generation: number;
  manifest: MapManifest | null;
  tiles: MapTile[];
}

export interface RegionCatalogVertex { x: number; z: number }
export type RegionCatalogType = "polygon" | "cuboid" | "global";
export type RegionCatalogOwnership = "managed" | "external";
export interface RegionCatalogFlag { type: string; value: string }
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

/**
 * Close codes. 4000–4999 is the range reserved for applications by RFC 6455, so none of
 * these can collide with a transport-level code.
 *
 * The plugin branches on these: some mean "retry with backoff", others mean "stop trying,
 * a human has to do something". Reconnecting forever against a revoked credential is how
 * a plugin turns itself into a denial-of-service against its own engine.
 */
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

export type GatewayCloseCode =
  (typeof GatewayCloseCode)[keyof typeof GatewayCloseCode];

/**
 * Close codes a plugin must NOT retry after — because no amount of retrying changes the
 * answer, and only a human can. Everything else is retryable.
 *
 * ## Why `UNAUTHORIZED` is NOT in this list
 *
 * It reads like the most terminal code of all, and treating it that way is a bug. The
 * plugin holds two credentials: its installation identity (the proof key enrolled from
 * Studio) and the 30-day server token minted for it. `UNAUTHORIZED` on the socket usually
 * means the **token** has expired — which the plugin fixes by itself, by renewing it with
 * the installation proof (`POST /api/mc/installations/server-token`). Stopping there would
 * take a server offline permanently, a month after a successful install, for a reason its
 * operator never did anything to cause.
 *
 * The genuinely terminal case is the installation underneath being rejected, and that
 * surfaces on the **renewal** call, not here. Keeping the two apart is what lets a token
 * expiry heal silently while a superseded installation still stops and says so.
 *
 * ## Why `SUPERSEDED` is not in it either
 *
 * It is terminal for the socket that receives it, not for the plugin — the connection
 * that displaced it is already live. But it must not be retried *eagerly*: when two
 * processes share one credential (a second server, a stale container, a developer's
 * probe) each supersedes the other, and an immediate reconnect on both sides is an
 * infinite ping-pong at full speed, a handshake and a session row each time. Retry it
 * slowly, and say out loud what is probably happening.
 */
export const GATEWAY_TERMINAL_CLOSE_CODES: readonly number[] = [
  GatewayCloseCode.PROTOCOL_VERSION_MISMATCH,
  GatewayCloseCode.SERVER_INACTIVE,
  GatewayCloseCode.REQUIRED_UPDATE,
];

/**
 * Whether a server currently holds a link.
 *
 * `never-connected` is a distinct state from `offline` and the distinction is the whole
 * point: it is the difference between "the operator has not finished installing" and
 * "the operator installed it and something broke". Collapsing them into a boolean is how
 * an install funnel becomes unmeasurable — and TTFCS (ADR-0016) is measured from it.
 */
export type ServerLinkStatus = "online" | "offline" | "never-connected";

/** One row of `GET /api/tenants/server-links` — link state with the server it belongs to. */
export interface ServerLinkRow extends ServerLinkState {
  serverId: string;
  serverName: string;
}

/** Why the engine refused a `/theatron link` attempt for a known server (Sprint 203). */
export type EnrollmentFailureReason = "expired" | "revoked" | "used";

/** First-link progress the connect page reads (Sprint 203). */
export interface ServerFirstLink {
  /** State of the newest enrollment token issued for this server. */
  token: "pending" | "consumed" | "expired" | "revoked" | "none";
  /** The last refused attempt; cleared by a successful enrollment. */
  lastFailure: { reason: EnrollmentFailureReason; at: string } | null;
  /** ISO-8601 of the first session ever; never moves once set. */
  firstLinkedAt: string | null;
  /** From the open session's module health; `null` while offline. */
  modules: { desired: number; loaded: number } | null;
}

/** What the dashboard shows for a server's link. */
export interface ServerLinkState {
  status: ServerLinkStatus;
  /** Present only on `GET /api/tenants/server-links/:serverId`. */
  firstLink?: ServerFirstLink;
  /**
   * Opaque identity of the authenticated socket currently serving this link. It is present
   * only while the server is online and changes when a newer socket replaces the link.
   * Consumers use it solely to invalidate connection-owned in-memory state.
   */
  liveConnectionToken: string | null;
  /** ISO-8601. `null` exactly when `status` is `never-connected`. */
  lastSeenAt: string | null;
  /** From the last `link.hello`. `null` until a first successful link. */
  pluginVersion: string | null;
  /** Exact installed build target when reported by a post-cutover kernel. */
  pluginTarget: string | null;
  /**
   * The Minecraft version the plugin reported at link time — the single source of truth
   * (ADR-0029). Echoes `servers.minecraft_version`. `null` until a first successful link.
   */
  minecraftVersion: string | null;

  /**
   * LIVE presence, from the last heartbeat of a session that is open RIGHT NOW.
   *
   * `null` whenever `status !== "online"`, and `null` on an online server whose plugin has
   * not reported a count yet. It is never a historical value: an offline server does not
   * report "0 players", it reports nothing, because the engine has no idea what is
   * happening on a machine it is not connected to. Rendering a stale count as current is
   * the failure mode this nullability exists to prevent.
   *
   * NOT TELEMETRY. Nothing is stored — see `LinkSession.onlinePlayers` in
   * `GATEWAY_MODULE/ports/session-registry.port.ts` for why that boundary is the whole
   * reason these two fields are allowed to exist before Track B1.
   */
  onlinePlayers: number | null;
  /** Paper's rolling 1-minute TPS, same terms as `onlinePlayers`. Diagnostics only. */
  tps: number | null;
  /**
   * True only for a live authenticated link whose hello declared
   * {@link PROTECTED_RUNTIME_CAPABILITY}. Legacy/offline links are false so Studio keeps the
   * rollout fallback path.
   */
  supportsProtectedRuntime: boolean;
  /** True only while the authenticated live link declares the viewport-driven map contract. */
  supportsMapViewport: boolean;
  moduleHealth: LinkHello["moduleHealth"] | null;
  /**
   * The Engine's desired Bedrock Support state for this server (ADR-0147), independent of the
   * link: `unavailable` when the lane has no certified Provider Set. Absent from engines
   * predating it. The live side is `moduleHealth.bedrock`.
   */
  bedrock?: import("./bedrock").BedrockPlanStatus;
}
