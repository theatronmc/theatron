/**
 * Bedrock Support (ADR-0147, Sprint 194): the contract between the Engine's Bedrock Provider Set
 * catalog, the Server Module Plan and the plugin's `bedrock` Runtime Module.
 *
 * A **Bedrock Provider Set** is the certified group of provider artifacts that deliver Bedrock
 * Support on one Minecraft lane: Geyser-Spigot and Floodgate, plus ViaVersion when the lane is
 * older than Geyser's Java version or ViaBackwards when it is newer.
 */

export const BEDROCK_UPSTREAM_PROJECTS = ["geyser", "floodgate", "viaversion", "viabackwards"] as const;
export type BedrockUpstreamProject = (typeof BEDROCK_UPSTREAM_PROJECTS)[number];

/** The Java protocol adapter a Set may carry. */
export type BedrockProtocolAdapter = Extract<BedrockUpstreamProject, "viaversion" | "viabackwards">;

/**
 * The only hosts the Engine's upstream fetcher may contact (ADR-0147 §2). A URL on any other host
 * is refused before a connection is opened; `hangarcdn` serves the Hangar downloads.
 */
export const BEDROCK_UPSTREAM_HOSTS = [
  "download.geysermc.org",
  "hangar.papermc.io",
  "hangarcdn.papermc.io",
] as const;

export const BEDROCK_PROVIDER_SET_STATES = ["candidate", "certified", "blocked", "superseded"] as const;
export type BedrockProviderSetState = (typeof BEDROCK_PROVIDER_SET_STATES)[number];

/** Why a Set was certified: a new Bedrock version cannot wait, a bugfix can. */
export const BEDROCK_PROMOTION_RULES = ["fast-lane", "slow-lane", "rollback", "admin"] as const;
export type BedrockPromotionRule = (typeof BEDROCK_PROMOTION_RULES)[number];

/**
 * What the `bedrock` module needs besides the jars, carried in the plan (and so in its hash).
 * Present only when Bedrock Support is on and the lane has a certified Set.
 */
export interface BedrockPlanSection {
  setId: string;
  /** Monotonic per lane; a higher number is a newer Set. */
  seq: number;
  /** The Java version Geyser's client speaks, e.g. `26.2`. */
  geyserJavaVersion: string;
  /** Bedrock versions the Set's Geyser accepts, e.g. `["26.30", …, "26.51"]`. */
  bedrockVersions: string[];
  /** The Java protocol adapter in the Set, if the lane is not Geyser's Java version. */
  adapter?: BedrockProtocolAdapter;
  /**
   * ViaVersion `block-versions` admitting exactly the lane and Geyser's Java version. Written only
   * when Theatron installed ViaVersion; never into an adopted one (ADR-0147 §6).
   */
  viaBlockVersions?: string[];
}

/**
 * Why a server with Bedrock Support on gets no Set, for clients that word it themselves:
 * - `plugin-update`: the kernel is older than the first one that accepts a Set;
 * - `version-unknown`: the server's Minecraft version is not known yet (it has not linked);
 * - `no-set`: its lane has no certified Set right now.
 */
export type BedrockUnavailableCause = "plugin-update" | "version-unknown" | "no-set";

/** The Engine's view of Bedrock Support for one server, carried beside the plan on the link. */
export type BedrockPlanStatus =
  | { state: "off" }
  | { state: "unavailable"; reason: string; cause: BedrockUnavailableCause }
  | { state: "ready"; set: BedrockPlanSection };

/** Who put a Set member on the server: Theatron, or the operator before Theatron adopted it. */
export type BedrockProviderOrigin = "installed" | "adopted";

/**
 * Bounded live evidence the `bedrock` module reports on `link.hello` / `link.heartbeat`. Never part
 * of a plan hash. The Engine keeps the latest per server for the status card and counts Set
 * outcomes from it for automatic rollback.
 */
export interface BedrockRuntimeStatus {
  /**
   * - `active`: Geyser is enabled and listening.
   * - `restart-pending`: a Set (or the first activation) is staged; the next restart applies it.
   * - `degraded`: Geyser or a Set member failed; `reason` says what.
   */
  state: "active" | "restart-pending" | "degraded";
  /** The Set whose members are running now; absent before the first restart. */
  setId?: string;
  reason?: string;
  geyserEnabled: boolean;
  floodgateEnabled: boolean;
  /** The UDP port Geyser listens on. Never a claim that the port is reachable from the internet. */
  listeningPort?: number;
  /** As reported by the running Geyser (`GeyserApi.supportedBedrockVersions()`). */
  bedrockVersions?: string[];
  javaVersion?: string;
  origins?: Partial<Record<BedrockUpstreamProject, BedrockProviderOrigin>>;
  /** Custom Items for Bedrock players (ADR-0152); absent while the server has no Bedrock Pack. */
  customItems?: BedrockCustomItemsStatus;
}

/** Never degrades Bedrock Support: the problems are shown on the Bedrock players card as they are. */
export interface BedrockCustomItemsStatus {
  /** Custom Items newer than the running Geyser's mappings wait for the next restart. */
  restartPending: boolean;
  /** An operator mapping claiming one of ours, custom items off in the operator's Geyser, a pack that failed to verify. */
  problems: string[];
}

/** What servers reported on one Set; only `failedAfterHealthy` counts toward automatic rollback. */
export interface BedrockObservationCounts {
  /** Servers that reported on the Set at all: the "servers that moved to it". */
  reported: number;
  healthy: number;
  failed: number;
  /** Failed on this Set while healthy on the one before: the only failures that count as evidence. */
  failedAfterHealthy: number;
}

export interface BedrockAdminSetMember {
  project: BedrockUpstreamProject;
  version: string;
  build: string;
}

export interface BedrockAdminSet {
  id: string;
  seq: number;
  state: BedrockProviderSetState;
  adapter: BedrockProtocolAdapter | null;
  members: BedrockAdminSetMember[];
  geyserJavaVersion: string;
  bedrockVersions: string[];
  viaBlockVersions: string[] | null;
  promotionRule: BedrockPromotionRule | null;
  promotedAt: string | null;
  heldReason: string | null;
  blockedReason: string | null;
  pinned: boolean;
  observations: BedrockObservationCounts;
}

export interface BedrockAdminLane {
  lane: string;
  minecraftVersion: string;
  pinned: boolean;
  sets: BedrockAdminSet[];
}
