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
import { present } from "engine/shared/present.ts";

const PLUGIN_NAMES: Record<BedrockUpstreamProject, string> = {
  geyser: "Geyser-Spigot",
  floodgate: "floodgate",
  viaversion: "ViaVersion",
  viabackwards: "ViaBackwards",
};

const LANE_UNKNOWN = "The server's Minecraft version is not known yet.";

// A 0.3.7 kernel refuses a `required: false` pin and the whole notice with it.
export const BEDROCK_MIN_PLUGIN_VERSION = "0.4.0";
const KERNEL_TOO_OLD = `Bedrock Support needs Theatron plugin ${BEDROCK_MIN_PLUGIN_VERSION} or newer. It starts after the plugin updates.`;

export function kernelSupportsBedrock(installedPluginVersion: string | null | undefined): boolean {
  const version = semver.valid(installedPluginVersion ?? null);
  return version !== null && semver.gte(version, BEDROCK_MIN_PLUGIN_VERSION);
}

export interface BedrockServerInput {
  serverId: string;
  bedrockSupport: boolean;
}

export interface BedrockLaneResolution {
  status: BedrockPlanStatus;
  input: BedrockPlanInput | null;
}

type ServedLookup = (lane: string) => Promise<BedrockProviderSet | null>;

@Injectable()
export class BedrockPlanService {
  constructor(
    private readonly sets: BedrockProviderSetRepository,
    private readonly artifacts: BedrockUpstreamArtifactRepository,
    private readonly servers: ServerRepository,
  ) {}

  async serverInput(serverId: string): Promise<BedrockServerInput> {
    return { serverId, bedrockSupport: (await this.servers.findById(serverId))?.bedrockSupport ?? false };
  }

  resolve(
    server: BedrockServerInput | undefined,
    lane: string | null | undefined,
    kernelReady: boolean,
  ): Promise<BedrockLaneResolution> {
    return this.resolveOne(server, lane ?? null, kernelReady, (key) => this.served(key), true);
  }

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
    const dependencies = setMemberIds(set).map((id) => memberPin(present(members.get(id), `Bedrock artifact ${id}`)));
    return { section: planSection(set), dependencies };
  }

  private async unavailableReason(lane: string): Promise<string> {
    const latest = await this.sets.latestForLane(lane);
    return latest?.heldReason
      ? `No certified Bedrock Provider Set for ${lane}: ${latest.heldReason}.`
      : `No certified Bedrock Provider Set for ${lane} yet.`;
  }
}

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
