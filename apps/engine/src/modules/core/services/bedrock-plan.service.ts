import { Injectable } from "@nestjs/common";
import semver from "semver";
import {
  DEPENDENCY_KEY_PREFIX,
  PLUGIN_EXACT_TARGETS,
  type BedrockPlanSection,
  type BedrockPlanStatus,
  type BedrockUpstreamProject,
  type PluginDependency,
} from "@apeyron-engineering/shared-types";
import { BedrockProviderSetRepository } from "engine/modules/core/database/repositories/bedrock-provider-set.repository.ts";
import { BedrockUpstreamArtifactRepository } from "engine/modules/core/database/repositories/bedrock-upstream-artifact.repository.ts";
import { ServerRepository } from "engine/modules/core/database/repositories/server.repository.ts";
import type { BedrockProviderSet } from "engine/modules/core/database/entities/bedrock-provider-set.entity.ts";
import type { BedrockUpstreamArtifact } from "engine/modules/core/database/entities/bedrock-upstream-artifact.entity.ts";
import type { Server } from "engine/modules/core/database/entities/server.entity.ts";
import type { BedrockPlanInput } from "engine/modules/core/domain/server-module-plan.ts";
import { setMemberIds } from "engine/modules/core/domain/bedrock/bedrock-set-members.ts";

/** The Bukkit plugin name each Set member installs as (the plugin's `SetMember`). */
const PLUGIN_NAMES: Record<BedrockUpstreamProject, string> = {
  geyser: "Geyser-Spigot",
  floodgate: "floodgate",
  viaversion: "ViaVersion",
  viabackwards: "ViaBackwards",
};

const LANE_UNKNOWN = "The server's Minecraft version is not known yet.";

/**
 * The first kernel that accepts a Set in its plan. A 0.3.7 kernel refuses a `required: false` pin
 * and with it the WHOLE notice, its own update included, so a Set sent to it would freeze the server
 * on 0.3.7. Older kernels get no Set; the plan's kernel update brings them here.
 */
export const BEDROCK_MIN_PLUGIN_VERSION = "0.4.0";
const KERNEL_TOO_OLD = `Bedrock Support needs Theatron plugin ${BEDROCK_MIN_PLUGIN_VERSION} or newer. It starts after the plugin updates.`;

/** Whether the installed kernel accepts a Set. An unknown version is not trusted with one. */
export function kernelSupportsBedrock(installedPluginVersion: string | null | undefined): boolean {
  const version = semver.valid(installedPluginVersion ?? null);
  return version !== null && semver.gte(version, BEDROCK_MIN_PLUGIN_VERSION);
}

/** What a plan resolution needs to know about the server for Bedrock Support. */
export interface BedrockServerInput {
  serverId: string;
  bedrockSupport: boolean;
}

export interface BedrockLaneResolution {
  status: BedrockPlanStatus;
  /**
   * What `resolveServerModulePlan` needs, or `null` for no Bedrock in the plan. Present with a
   * `ready` status, and with `unavailable` when the server keeps the Set it last ran (ADR-0147 §3).
   */
  input: BedrockPlanInput | null;
}

type ServedLookup = (lane: string) => Promise<BedrockProviderSet | null>;

/**
 * What Bedrock Support contributes to one server's plan (ADR-0147 §3, Sprint 194.3). The cascade
 * lives once, in {@link resolveOne}:
 *
 * - setting off → `off`, nothing in the plan;
 * - the lane serves a Set (its pin, else its certified Set) → `ready` with that Set;
 * - otherwise → `unavailable` with a reason, never a plan conflict. The server keeps the Set it
 *   last reported running, unless that Set was blocked, so a lane losing its Set removes nothing.
 *
 * Set members are pinned `required: false`: a member that fails to download degrades Bedrock (the
 * `bedrock` module reports it) and never fails the rest of the plan, deployments included.
 */
@Injectable()
export class BedrockPlanService {
  constructor(
    private readonly sets: BedrockProviderSetRepository,
    private readonly artifacts: BedrockUpstreamArtifactRepository,
    private readonly servers: ServerRepository,
  ) {}

  /** The server's Bedrock input for a plan resolution. Tenant-scoped: runs in the server's frame. */
  async serverInput(serverId: string): Promise<BedrockServerInput> {
    return { serverId, bedrockSupport: (await this.servers.findById(serverId))?.bedrockSupport ?? false };
  }

  /**
   * @param kernelReady the installed kernel accepts a Set ({@link kernelSupportsBedrock}); a local
   *                    checkout runs its own kernel and always does
   */
  resolve(
    server: BedrockServerInput | undefined,
    lane: string | null | undefined,
    kernelReady: boolean,
  ): Promise<BedrockLaneResolution> {
    return this.resolveOne(server, lane ?? null, kernelReady, (key) => this.served(key), true);
  }

  /** The link-state view for a page of servers: one query for their lanes' served Sets. */
  async statusesFor(servers: Server[]): Promise<Map<string, BedrockPlanStatus>> {
    const lanes = [
      ...new Set(servers.filter((server) => server.bedrockSupport).flatMap((server) => laneOf(server) ?? [])),
    ];
    const served = await this.sets.servedForLanes(lanes);
    const out = new Map<string, BedrockPlanStatus>();
    for (const server of servers) {
      const resolution = await this.resolveOne(
        { serverId: server.id, bedrockSupport: server.bedrockSupport },
        laneOf(server),
        kernelSupportsBedrock(server.pluginVersion),
        async (lane) => served.get(lane) ?? null,
        false,
      );
      out.set(server.id, resolution.status);
    }
    return out;
  }

  private async resolveOne(
    server: BedrockServerInput | undefined,
    lane: string | null,
    kernelReady: boolean,
    served: ServedLookup,
    withInput: boolean,
  ): Promise<BedrockLaneResolution> {
    if (!server?.bedrockSupport) return { status: { state: "off" }, input: null };
    if (!kernelReady) {
      return { status: { state: "unavailable", reason: KERNEL_TOO_OLD, cause: "plugin-update" }, input: null };
    }
    if (!lane) return { status: { state: "unavailable", reason: LANE_UNKNOWN, cause: "version-unknown" }, input: null };
    const set = await served(lane);
    if (set) {
      const section = planSection(set);
      return { status: { state: "ready", set: section }, input: withInput ? await this.planInput(set) : null };
    }
    const status: BedrockPlanStatus = {
      state: "unavailable",
      reason: await this.unavailableReason(lane),
      cause: "no-set",
    };
    const kept = withInput ? await this.sets.lastRunningFor(server.serverId, lane) : null;
    return { status, input: kept ? await this.planInput(kept) : null };
  }

  private async served(lane: string): Promise<BedrockProviderSet | null> {
    return (await this.sets.servedForLanes([lane])).get(lane) ?? null;
  }

  private async planInput(set: BedrockProviderSet): Promise<BedrockPlanInput> {
    const members = await this.artifacts.findByIds(setMemberIds(set));
    return { section: planSection(set), dependencies: setMemberIds(set).map((id) => memberPin(members.get(id)!)) };
  }

  private async unavailableReason(lane: string): Promise<string> {
    const latest = await this.sets.latestForLane(lane);
    return latest?.heldReason
      ? `No certified Bedrock Provider Set for ${lane}: ${latest.heldReason}.`
      : `No certified Bedrock Provider Set for ${lane} yet.`;
  }
}

/** The exact lane a server runs: the reported target, else the one for its Minecraft version. */
export function laneOf(
  server: Pick<Server, "pluginTarget" | "minecraftVersion" | "declaredMinecraftVersion">,
): string | null {
  if (server.pluginTarget) return server.pluginTarget;
  const version = server.minecraftVersion ?? server.declaredMinecraftVersion;
  return PLUGIN_EXACT_TARGETS.find((target) => target.minecraftVersion === version)?.name ?? null;
}

function planSection(set: BedrockProviderSet): BedrockPlanSection {
  return {
    setId: set.id,
    seq: set.seq,
    geyserJavaVersion: set.geyserJavaVersion,
    bedrockVersions: [...set.bedrockVersions],
    ...(set.adapter ? { adapter: set.adapter } : {}),
    ...(set.viaBlockVersions ? { viaBlockVersions: [...set.viaBlockVersions] } : {}),
  };
}

/**
 * A member as a provider pin. Geyser and Floodgate come from our mirror (their build number in the
 * version, which the plugin's never-downgrade rule reads). ViaVersion/ViaBackwards are fetched from
 * the Hangar URL (spike §5); their `key` names the artifact for the ownership ledger only.
 */
function memberPin(artifact: BedrockUpstreamArtifact): PluginDependency {
  const name = PLUGIN_NAMES[artifact.project];
  if (artifact.mirrorKey) {
    return {
      kind: "plugin",
      name,
      version: `${artifact.upstreamVersion}-b${artifact.upstreamBuild}`,
      key: artifact.mirrorKey,
      sha256: artifact.upstreamSha256,
      required: false,
    };
  }
  const slug = artifact.upstreamVersion.replace(/[^\w.-]/g, "_");
  return {
    kind: "plugin",
    name,
    version: artifact.upstreamVersion,
    key: `${DEPENDENCY_KEY_PREFIX}${artifact.project}/${artifact.project}-${slug}.jar`,
    upstreamUrl: artifact.upstreamUrl,
    sha256: artifact.upstreamSha256,
    required: false,
  };
}
