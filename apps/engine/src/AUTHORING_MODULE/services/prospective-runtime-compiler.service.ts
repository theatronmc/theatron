import { runtimePublicationContracts } from "../../CORE_MODULE/domain/runtime-publication-contracts.ts";
import { Inject, Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import {
  finalizeRuntimeSnapshot,
  LOCAL_DEVELOPMENT_CAPABILITY,
  RESOURCE_PACK_COMPILER_VERSION as PACK_COMPILER_VERSION,
  runtimeContentItemResource,
  type AuthoringResourceDiagnostic,
  type PublishCaptureCandidate,
  type ResourcePackExactTarget,
  type ResourcePackBuildInput,
  type RuntimeSnapshotManifest,
} from "@apeyron-engineering/shared-types";
import { PluginReleaseService } from "../../CORE_MODULE/services/plugin-release.service.ts";
import { RuntimeCompilationError } from "./runtime-kind-compiler.registry.ts";
import { RuntimeSnapshotCompilerService } from "./runtime-snapshot-compiler.service.ts";
import { ResourcePackInputService } from "./resource-pack-input.service.ts";
import { GesturePackInputService } from "./gesture-pack-input.service.ts";
import { RuntimeHostCapabilitiesRegistry } from "./runtime-host-capabilities.registry.ts";
import { playerEmotesAllowed, resourcePackPlanSizeDiagnostic } from "./runtime-compilation/feature-gates.ts";
import { USAGE_POLICY, type UsagePolicy } from "../../TENANCY_MODULE/limits/tenant-limits.port.ts";
import { CatalogUnlockService } from "./catalog-unlock.service.ts";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";

@Injectable()
export class ProspectiveRuntimeCompilerService {
  constructor(
    private readonly runtime: RuntimeSnapshotCompilerService,
    private readonly packInputs: ResourcePackInputService,
    private readonly releases: PluginReleaseService,
    private readonly gestures: GesturePackInputService,
    private readonly hosts: RuntimeHostCapabilitiesRegistry,
    @Inject(USAGE_POLICY) private readonly limits: UsagePolicy,
    private readonly unlocks: CatalogUnlockService,
    private readonly servers: ServerRepository,
  ) {}

  async compile(
    serverId: string,
    candidate: PublishCaptureCandidate,
  ): Promise<{
    manifest: Awaited<ReturnType<RuntimeSnapshotCompilerService["compile"]>>;
    exactTarget: ResourcePackExactTarget;
    presentationInputHash: string;
    resourcePackBuildInput: ResourcePackBuildInput | null;
    /** The tenant's `resource-pack.max-bytes` the estimate used; the build is held to it too. */
    resourcePackMaxArtifactBytes: number;
    /** `resource-pack.plan-size` when the pack's input already exceeds the plan. */
    packDiagnostics: AuthoringResourceDiagnostic[];
    clipIds: string[];
  }> {
    const base = await this.runtime.compile(candidate);
    // Every pack carries the Gesture clips the tenant may use (ADR-0112, Sprint 150) — always Talk —
    // whose runtime bundle only the Gesture module materializes, so every publication requires it.
    const { gesture, clipIds } = await this.gestures.capture((await this.unlocks.tenantLocks()).clips);
    const requiredCapabilities = [...new Set([...base.requiredCapabilities, "gesture"])];
    const contracts = runtimePublicationContracts(base.resources);
    const plan = await this.resolveResourcePackPlan(
      serverId,
      presentationCapabilities(requiredCapabilities, candidate),
      contracts,
    );
    if (!plan) {
      throw new RuntimeCompilationError([
        {
          code: "resource-pack.target-unavailable",
          path: "server.pluginTarget",
          message: "The server does not have an exact release compatible with the resource pack yet.",
        },
      ]);
    }
    const resourcePackBuildInput = await this.packInputs.createBuildInput({
      candidate,
      exactTarget: plan.exactTarget,
      modulePlanHash: plan.modulePlanHash,
      contributions: plan.contributions,
      bedrock: plan.bedrock,
      compilerVersion: PACK_COMPILER_VERSION,
      targetRegistries: await this.targetRegistries(serverId, plan.exactTarget),
      capturedGesture: gesture,
    });
    // The tenant's own values: an operator publishing for a tenant is held to its plan too.
    const features = await this.limits.workspaceValues();
    const resourcePackMaxArtifactBytes = features["resource-pack.max-bytes"];
    if (resourcePackBuildInput.requirement === "none" && plan.contributions.length === 0) {
      return {
        manifest: base,
        exactTarget: resourcePackBuildInput.exactTarget,
        presentationInputHash: resourcePackBuildInput.presentationInputHash,
        resourcePackBuildInput: null,
        resourcePackMaxArtifactBytes,
        packDiagnostics: [],
        clipIds: [],
      };
    }
    // Reported beside the manifest, not thrown: the review still shows every other change.
    const planSize = resourcePackPlanSizeDiagnostic(resourcePackBuildInput, resourcePackMaxArtifactBytes);
    const playerEmotes = playerEmotesAllowed(features);
    const manifest = await finalizeRuntimeSnapshot({
      resources: [
        ...base.resources,
        ...resourcePackBuildInput.contentResources.map(runtimeContentItemResource),
        ...resourcePackBuildInput.hudResources,
        ...(resourcePackBuildInput.gesture
          ? [
              {
                // One resource for the whole Bundled Gesture Catalog the pack carries (ADR-0111), with
                // the plan's player-emote decision frozen into it (ADR-0116 §6). Not part of the pack
                // identity: the flag changes the snapshot, never the built pack.
                kind: "theatron:gesture.bundle",
                key: "theatron:gestures",
                schemaVersion: 1,
                requiredCapabilities: ["gesture"],
                body: {
                  compilerVersion: resourcePackBuildInput.gesture.compilerVersion,
                  sources: resourcePackBuildInput.gesture.sources.map(({ sha256 }) => sha256),
                  presentationInputHash: resourcePackBuildInput.presentationInputHash,
                  playerEmotes,
                },
              },
            ]
          : []),
      ],
      assets: [
        ...base.assets,
        ...resourcePackBuildInput.assets
          .filter((asset) => asset.kind !== "base-pack")
          .map((asset) => ({
            hash: asset.sha256,
            mediaType: asset.mediaType,
            sizeBytes: asset.sizeBytes,
            ...(asset.logicalPath ? { logicalPath: asset.logicalPath } : {}),
          })),
      ],
      requiredCapabilities,
    });
    return {
      manifest,
      exactTarget: resourcePackBuildInput.exactTarget,
      presentationInputHash: resourcePackBuildInput.presentationInputHash,
      resourcePackBuildInput,
      resourcePackMaxArtifactBytes,
      clipIds: resourcePackBuildInput.gesture ? clipIds : [],
      packDiagnostics: planSize ? [planSize] : [],
    };
  }

  /** `manager`: the recording transaction's, so the tenant's holdings are read inside it. */
  async matchesPresentationBinding(
    serverId: string,
    candidate: PublishCaptureCandidate,
    expected: {
      exactTarget: ResourcePackExactTarget;
      presentationInputHash: string;
    },
    manager?: EntityManager,
  ): Promise<boolean> {
    try {
      const base = await this.runtime.compile(candidate);
      const { gesture } = await this.gestures.capture((await this.unlocks.tenantLocks(manager)).clips);
      const capabilities = [...new Set([...base.requiredCapabilities, "gesture"])];
      const contracts = runtimePublicationContracts(base.resources);
      const plan = await this.resolveResourcePackPlan(
        serverId,
        presentationCapabilities(capabilities, candidate),
        contracts,
      );
      if (!plan) return false;
      return await this.packInputs.matchesBinding(
        {
          candidate,
          capturedGesture: gesture,
          exactTarget: plan.exactTarget,
          modulePlanHash: plan.modulePlanHash,
          contributions: plan.contributions,
          bedrock: plan.bedrock,
          compilerVersion: PACK_COMPILER_VERSION,
          targetRegistries: await this.targetRegistries(serverId, plan.exactTarget),
        },
        expected,
      );
    } catch (error) {
      if (error instanceof RuntimeCompilationError) return false;
      throw error;
    }
  }

  private async targetRegistries(serverId: string, exactTarget: ResourcePackExactTarget) {
    const catalog = (await this.servers.findById(serverId))?.contentCapabilities;
    return catalog?.minecraftVersion === exactTarget.slice("paper-".length)
      ? { registries: catalog.registries, registryConstraints: catalog.registryConstraints }
      : undefined;
  }

  /**
   * Resolve the pack target without compiling the complete Working Draft. `baseline` is the
   * latest accepted Runtime Snapshot manifest — its required capabilities and module contracts
   * stand in for a full recompile, so this stays comparable to the plan a full publish would
   * have resolved (and to a `buildInput` inherited from that baseline via `replaceBasePack`).
   * Passing empty capabilities/contracts here would permanently disagree with any inherited
   * `modulePlanHash` once the server needs any capability (e.g. `content`, `hud`).
   */
  async resolveScopedResourcePackPlan(serverId: string, baseline: RuntimeSnapshotManifest | null) {
    return this.resolveResourcePackPlan(
      serverId,
      baseline?.requiredCapabilities ?? [],
      baseline ? runtimePublicationContracts(baseline.resources) : [],
    );
  }

  private async resolveResourcePackPlan(
    serverId: string,
    requiredCapabilities: string[],
    contracts: ReturnType<typeof runtimePublicationContracts>,
  ) {
    const host = await this.hosts.current(serverId);
    return process.env.NODE_ENV === "development" && host?.has(LOCAL_DEVELOPMENT_CAPABILITY)
      ? this.releases.resolveLocalResourcePackPlan(serverId, requiredCapabilities, contracts)
      : this.releases.resolveResourcePackPlan(serverId, requiredCapabilities, contracts);
  }
}

/** Content resources are emitted by pack normalization after the module plan is resolved. */
function presentationCapabilities(base: string[], candidate: PublishCaptureCandidate): string[] {
  return [
    ...new Set([
      ...base,
      ...((candidate.composition.items?.length ?? 0) > 0 ? ["content", "content:item-runtime-v1"] : []),
    ]),
  ].sort();
}
