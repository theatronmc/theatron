export const BEDROCK_UPSTREAM_PROJECTS = ["geyser", "floodgate", "viaversion", "viabackwards"] as const;
export type BedrockUpstreamProject = (typeof BEDROCK_UPSTREAM_PROJECTS)[number];

export type BedrockProtocolAdapter = Extract<BedrockUpstreamProject, "viaversion" | "viabackwards">;

/** The only hosts the Engine upstream fetcher may contact; a URL on any other host is refused. */
export const BEDROCK_UPSTREAM_HOSTS = ["download.geysermc.org", "hangar.papermc.io", "hangarcdn.papermc.io"] as const;

export const BEDROCK_PROVIDER_SET_STATES = ["candidate", "certified", "blocked", "superseded"] as const;
export type BedrockProviderSetState = (typeof BEDROCK_PROVIDER_SET_STATES)[number];

export const BEDROCK_PROMOTION_RULES = ["fast-lane", "slow-lane", "rollback", "admin"] as const;
export type BedrockPromotionRule = (typeof BEDROCK_PROMOTION_RULES)[number];

/** Carried in the plan, and so in its hash. Present only when Bedrock Support is on and the lane has a certified Set. */
export interface BedrockPlanSection {
  setId: string;
  /** Monotonic per lane; a higher number is a newer Set. */
  seq: number;
  geyserJavaVersion: string;
  bedrockVersions: string[];
  adapter?: BedrockProtocolAdapter;
  /**
   * ViaVersion `block-versions` admitting exactly the lane and Geyser's Java version. Written only
   * when Theatron installed ViaVersion; never into an adopted one.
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

export type BedrockPlanStatus =
  | { state: "off" }
  | { state: "unavailable"; reason: string; cause: BedrockUnavailableCause }
  | { state: "ready"; set: BedrockPlanSection };

/** Who put a Set member on the server: Theatron, or the operator before Theatron adopted it. */
export type BedrockProviderOrigin = "installed" | "adopted";

/** Bounded live evidence reported on `link.hello` / `link.heartbeat`. Never part of a plan hash. */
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
  bedrockVersions?: string[];
  javaVersion?: string;
  origins?: Partial<Record<BedrockUpstreamProject, BedrockProviderOrigin>>;
  /** Custom Items for Bedrock players; absent while the server has no Bedrock Pack. */
  customItems?: BedrockCustomItemsStatus;
}

/** Never degrades Bedrock Support. */
export interface BedrockCustomItemsStatus {
  restartPending: boolean;
  problems: string[];
}

/** Only `failedAfterHealthy` counts toward automatic rollback. */
export interface BedrockObservationCounts {
  reported: number;
  healthy: number;
  failed: number;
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
