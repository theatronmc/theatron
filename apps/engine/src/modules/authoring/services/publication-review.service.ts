import { captureItemMechanicReview } from "@apeyron-engineering/shared-types";
import { compileReachableScopedFlow, scopedFlowOwners } from "./runtime-compilation/scoped-flow-model.ts";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  buildPublicationReviewDiff,
  buildPublicationFlowRuntimeSummary,
  normalizeRegionPolicy,
  normalizeScopedFlow,
  PUBLICATION_SCOPE,
  publicationResourceHasPresentation,
  RESOURCE_PACK_COMPILER_VERSION,
  type AuthoringResourceDiagnostic,
  type ServerResourcePackArchive,
  type PublicationReviewAdvisory,
  type PublishCaptureCandidate,
  type ResourcePackBuildInput,
  type RuntimeResource,
  type RuntimeSnapshotManifest,
} from "@apeyron-engineering/shared-types";
import { ServerService } from "engine/modules/core";
import { AcquiredDeploymentRepository } from "engine/modules/authoring/database/repositories/acquired-deployment.repository.ts";
import { missingBedrockPack } from "engine/modules/authoring/database/repositories/runtime-publication.repository.ts";
import type { AcquiredDeployment } from "engine/modules/authoring/database/entities/acquired-deployment.entity.ts";
import { ServerCompositionRepository } from "engine/modules/authoring/database/repositories/server-composition.repository.ts";
import { ServerSettingsRepository } from "engine/modules/authoring/database/repositories/server-settings.repository.ts";
import { PublishCaptureService, resourcePackArchive } from "./publish-capture.service.ts";
import { RuntimeCapabilityPreflightService } from "./runtime-capability-preflight.service.ts";
import { RuntimeCompilationError } from "./runtime-kind-compiler.registry.ts";
import { ProspectiveRuntimeCompilerService } from "./prospective-runtime-compiler.service.ts";
import { WorldBindingPreflightService } from "./world-binding-preflight.service.ts";
import { lockedFeatureDiagnostics, resourcePackPlanSizeDiagnostic } from "./runtime-compilation/feature-gates.ts";
import { catalogChanged } from "engine/modules/authoring/domain/catalog-locks.ts";
import { CatalogUnlockService } from "./catalog-unlock.service.ts";
import { ResourcePackInputService } from "./resource-pack-input.service.ts";
import { PLAN_SIZE_FAILURE } from "engine/modules/authoring/domain/resource-pack-build-failure.ts";
import { USAGE_POLICY, type UsagePolicy } from "engine/modules/tenancy";
import { ServerRuntimeContributorRegistry } from "./server-runtime-contributor.registry.ts";

@Injectable()
export class PublicationReviewService {
  constructor(
    private readonly servers: ServerService,
    private readonly compositions: ServerCompositionRepository,
    private readonly settings: ServerSettingsRepository,
    private readonly captures: PublishCaptureService,
    private readonly compiler: ProspectiveRuntimeCompilerService,
    private readonly acquisitions: AcquiredDeploymentRepository,
    private readonly capabilities: RuntimeCapabilityPreflightService,
    private readonly worldBindings: WorldBindingPreflightService,
    @Inject(USAGE_POLICY) private readonly limits: UsagePolicy,
    private readonly resourcePackInputs: ResourcePackInputService,
    private readonly unlocks: CatalogUnlockService,
    private readonly contributors: ServerRuntimeContributorRegistry,
  ) {}

  /**
   * What blocks a resource-pack-only publication: the draft's pack diagnostics, except its plan
   * size, which is measured on the pack this scope actually builds (`scopedBuildInput`, shared with
   * the publish) — a heavy unpublished draft neither blocks the pack nor hides an oversized one.
   */
  private async resourcePackScopeDiagnostics(
    serverId: string,
    latest: AcquiredDeployment | null,
    archive: ServerResourcePackArchive | null,
    draftDiagnostics: AuthoringResourceDiagnostic[],
  ): Promise<AuthoringResourceDiagnostic[]> {
    const draft = draftDiagnostics.filter(
      (diagnostic) => diagnostic.code.startsWith("resource-pack.") && diagnostic.code !== PLAN_SIZE_FAILURE,
    );
    if (latest) draft.push(...(await this.unlocks.baselineDiagnostics(latest.publicationState)));
    try {
      const scoped = await this.resourcePackInputs.scopedBuildInput({
        previous: latest?.resourcePackBuild?.buildInput ?? null,
        previousTarget: latest?.exactTarget ?? null,
        hasBaseline: latest !== null,
        archive,
        compilerVersion: RESOURCE_PACK_COMPILER_VERSION,
        resolvePlan: () =>
          this.compiler.resolveScopedResourcePackPlan(serverId, latest?.runtimeSnapshot.manifest ?? null),
      });
      if (scoped.targetUnavailable) {
        return uniqueDiagnostics([
          ...draft,
          {
            code: "resource-pack.target-unavailable",
            path: "server.pluginTarget",
            message: "The server does not have an exact release compatible with the resource pack yet.",
          },
        ]);
      }
      const planSize = scoped.buildInput
        ? resourcePackPlanSizeDiagnostic(
            scoped.buildInput,
            (await this.limits.workspaceValues())["resource-pack.max-bytes"],
          )
        : null;
      return uniqueDiagnostics([...draft, ...(planSize ? [planSize] : [])]);
    } catch (error) {
      if (error instanceof RuntimeCompilationError) return uniqueDiagnostics([...draft, ...error.diagnostics]);
      throw error;
    }
  }

  /**
   * Whether the live publication pins the extension installation the server now has (owner Q26), derived from the
   * stored publications and the desired lock alone, so it shows whatever happened to the automatic republish (a lost
   * trigger, a crash, a newer publication in the way). Same check the republish runs. Silent when the newest accepted
   * publication already pins the server's installation: that one goes live next.
   */
  private async liveLockAdvisories(
    serverId: string,
    active: AcquiredDeployment,
    latest: AcquiredDeployment | null,
  ): Promise<PublicationReviewAdvisory[]> {
    const live = await this.contributors.rebind(serverId, active.runtimeSnapshot.manifest);
    if (live.status !== "rebound" && live.status !== "failed") return [];
    if (latest && latest.id !== active.id) {
      // The newer publication replaces the live one; a republication waits for it, so only its own pins matter.
      const next = await this.contributors.rebind(serverId, latest.runtimeSnapshot.manifest);
      if (next.status !== "rebound" && next.status !== "failed") return [];
      return [
        outdatedLiveAdvisory(
          "The live publication runs older extension versions than the server now has, and the newer publication waiting to go live was built for older ones too, so it will not apply and neither is updated automatically.",
          next.status === "failed" ? next.diagnostics : [],
        ),
      ];
    }
    if (live.status === "failed")
      return [
        outdatedLiveAdvisory(
          `The live publication was built for other extension versions than the server now runs and could not be updated automatically: ${live.diagnostics[0].message}`,
          live.diagnostics,
        ),
      ];
    return [
      outdatedLiveAdvisory(
        "The live publication was built for older extension versions than the server now has. Theatron republishes it automatically once the server reports it runs them; if this stays after the server restarted, publish again.",
        [],
        false,
      ),
    ];
  }

  async preview(serverId: string) {
    if (!(await this.servers.findById(serverId))) throw new NotFoundException("Server not found");
    await this.settings.reconcile(serverId);
    const composition =
      (await this.compositions.findByServerId(serverId)) ?? (await this.compositions.createForServerId(serverId));
    if (!composition) throw new NotFoundException("Server not found");

    const captured = await this.captures.capture(composition.id);
    const worldBindings = await this.worldBindings.reconcile(serverId, captured);
    const candidate = worldBindings.candidate;
    let advisories: PublicationReviewAdvisory[] = [];
    const active = await this.acquisitions.findActiveByServer(serverId);
    const latest = await this.acquisitions.findLatestByServer(serverId);
    const pending = latest && latest.id !== active?.id && hasUnsettledDelivery(latest) ? latest : null;
    const resourcePackSourceHash =
      candidate.publicationSlices?.find((slice) => slice.scope === PUBLICATION_SCOPE.RESOURCE_PACK)?.sourceHash ?? null;
    const acceptedResourcePackSourceHash =
      latest?.publicationState?.slices?.[PUBLICATION_SCOPE.RESOURCE_PACK]?.sourceHash ??
      latest?.resourcePackBuild?.buildInput.assets.find((asset) => asset.kind === "base-pack")?.sha256 ??
      null;
    const resourcePackValue = resourcePackArchive(candidate);
    const resourcePackChanged = latest
      ? acceptedResourcePackSourceHash === null
        ? resourcePackValue !== undefined && resourcePackValue !== null
        : acceptedResourcePackSourceHash !== resourcePackSourceHash
      : resourcePackValue !== undefined && resourcePackValue !== null;

    let manifest: RuntimeSnapshotManifest | null = null;
    let presentationInputHash: string | null = null;
    let packBuildInput: ResourcePackBuildInput | null = null;
    let clipIds: string[] = [];
    let diagnostics: AuthoringResourceDiagnostic[] = [...candidate.diagnostics, ...worldBindings.diagnostics];
    try {
      const compiled = await this.compiler.compile(serverId, candidate);
      manifest = compiled.manifest;
      presentationInputHash = compiled.presentationInputHash;
      packBuildInput = compiled.resourcePackBuildInput;
      clipIds = compiled.clipIds;
      diagnostics = [...diagnostics, ...missingPresentationDiagnostics(manifest), ...compiled.packDiagnostics];
      advisories = [
        ...duplicateRegionEffectAdvisories(manifest.resources, candidate),
        ...regionBehaviorPolicyAdvisories(manifest.resources),
      ];
    } catch (error) {
      // An unpublishable candidate makes the compiler re-throw its capture diagnostics verbatim.
      if (error instanceof RuntimeCompilationError)
        diagnostics = uniqueDiagnostics([...diagnostics, ...error.diagnostics]);
      else throw error;
    }
    // The plan gate and the catalog unlocks read the draft: a locked node, skin or clip is refused
    // whether or not the compiler got that far, and the snapshot never carries plan data (ADR-0116 §6).
    diagnostics = uniqueDiagnostics([
      ...diagnostics,
      ...(await lockedFeatureDiagnostics(candidate, () => this.limits.gatedValues())),
      ...(await this.unlocks.draftDiagnostics(candidate, clipIds)),
    ]);

    if (active) advisories.push(...(await this.liveLockAdvisories(serverId, active, latest)));

    const catalog = this.unlocks.references(candidate, clipIds);
    const referencesChanged = !!active && catalogChanged(active.publicationState.catalog, catalog);
    const alreadyAccepted =
      manifest !== null &&
      !catalogChanged(pending?.publicationState.catalog, catalog) &&
      pending?.sourceHash === candidate.sourceHash &&
      pending.runtimeSnapshot.contentHash === manifest.contentHash;
    const diff =
      manifest && !alreadyAccepted
        ? buildPublicationReviewDiff(
            active?.runtimeSnapshot.manifest ?? null,
            manifest,
            { active: active?.flowBookReview, candidate: candidate.flowBook },
            { active: active?.publicationState?.itemMechanicReview, candidate: captureItemMechanicReview(candidate) },
          )
        : buildPublicationReviewDiff(null, emptyManifest());
    const capabilityPreflight = manifest
      ? await this.capabilities.check(serverId, manifest.requiredCapabilities)
      : null;
    const semanticChangeCount = diff.counts.added + diff.counts.modified + diff.counts.removed;
    // The live pack was built with Bedrock Support in another state, by another compiler, or sealed
    // without its Bedrock Pack: the same content needs another build (ADR-0152 §1).
    const activeBuild = active?.resourcePackBuild ?? null;
    const presentationChanged =
      presentationInputHash !== null &&
      (active
        ? active.presentationInputHash !== presentationInputHash ||
          (activeBuild?.buildInput.bedrock === true) !== (packBuildInput?.bedrock === true) ||
          (activeBuild?.compilerVersion ?? null) !== (packBuildInput?.compilerVersion ?? null) ||
          (activeBuild !== null && missingBedrockPack(activeBuild))
        : packBuildInput !== null);
    const noGameplayChange =
      manifest !== null &&
      !presentationChanged &&
      !referencesChanged &&
      (active?.runtimeSnapshot.contentHash === manifest.contentHash || (!alreadyAccepted && semanticChangeCount === 0));
    const knownIncompatible = capabilityPreflight?.status === "missing_capabilities";
    const resourcePackDiagnostics = resourcePackChanged
      ? await this.resourcePackScopeDiagnostics(serverId, latest, resourcePackValue ?? null, diagnostics)
      : [];

    return {
      review: {
        sourceHash: candidate.sourceHash,
        activeContentHash: active?.runtimeSnapshot.contentHash ?? null,
        activeDeploymentId: active?.id ?? null,
        candidateContentHash: manifest?.contentHash ?? null,
        scopeSourceHash: resourcePackSourceHash ?? undefined,
      },
      scopes: {
        [PUBLICATION_SCOPE.RESOURCE_PACK]: {
          sourceHash: resourcePackSourceHash,
          changed: resourcePackChanged,
          publishable: resourcePackChanged && resourcePackDiagnostics.length === 0,
          diagnostics: resourcePackDiagnostics,
        },
      },
      publishable: diagnostics.length === 0 && !knownIncompatible && !noGameplayChange && !alreadyAccepted,
      hasSavedChanges:
        !alreadyAccepted &&
        (semanticChangeCount > 0 || presentationChanged || referencesChanged || diagnostics.length > 0),
      presentationChanged,
      noGameplayChange,
      alreadyAccepted,
      diff,
      diagnostics,
      advisories,
      capabilityPreflight,
      flowRuntimeSummary: buildPublicationFlowRuntimeSummary(manifest),
      active: active ? acquisitionSummary(active) : null,
      pending: pending ? acquisitionSummary(pending) : null,
    };
  }
}

function outdatedLiveAdvisory(
  summary: string,
  diagnostics: AuthoringResourceDiagnostic[],
  publishAgain = true,
): PublicationReviewAdvisory {
  return {
    code: "review.live-publication-outdated",
    path: diagnostics[0]?.path ?? "extensions",
    message: publishAgain ? `${summary} Publish again to run your content with the installed extensions.` : summary,
    details: { reasons: diagnostics.slice(0, 8).map((diagnostic) => diagnostic.message) },
  };
}

function regionBehaviorPolicyAdvisories(resources: RuntimeResource[]): PublicationReviewAdvisory[] {
  const advisories: PublicationReviewAdvisory[] = [];
  for (const region of resources.filter((resource) => resource.kind === "region")) {
    const policy = normalizeRegionPolicy(region.body.flags);
    const label = region.labels?.it ?? stringValue(region.body.key) ?? region.key;
    for (const module of records(region.body.modules)) {
      const id = stringValue(module.id);
      const type = stringValue(module.type);
      if (!id || !type) continue;
      const config = recordValue(module.config);
      let message: string | null = null;

      if (["mob-spawner", "animal-population", "wave-spawner"].includes(type) && policy.mobSpawning === "deny") {
        message = `In the Region “${label}” the policy blocks mob spawning, but the Behavior “${type}” tries to spawn them.`;
      } else if (type === "entry-requirement" && policy.entry === "deny") {
        message = `In the Region “${label}” entry is already denied to everyone: a role or item requirement can't grant it.`;
      } else if (
        type === "potion-effects" &&
        config.effect === "regeneration" &&
        policy.periodicHealth.mode === "heal"
      ) {
        message = `In the Region “${label}” Regeneration and periodic healing stack. Keep both only if that's intended.`;
      } else if (
        type === "item-use-restriction" &&
        [policy.use, policy.interact, policy.blockPlace].every((state) => state === "deny")
      ) {
        message = `In the Region “${label}” use, interaction and placing are already blocked: the item restriction is redundant.`;
      }
      if (!message) continue;
      advisories.push({
        code: "review.region-behavior-policy-overlap",
        path: `resources.${region.key}.modules.${id}`,
        message,
        details: { regionKey: region.key, moduleId: id, moduleType: type },
      });
    }
  }
  return advisories;
}

const EFFECT_LABELS = {
  "potion-effect": { behavior: "Potion effect", action: "Apply effect" },
  sound: { behavior: "Ambient sound", action: "Play sound" },
} as const;

const AMBIENT_SOUND_KEYS: Record<string, string> = {
  cave: "minecraft:ambient.cave",
  water: "minecraft:ambient.underwater.loop",
  fire: "minecraft:block.fire.ambient",
  birds: "minecraft:entity.parrot.ambient",
  wind: "minecraft:item.elytra.flying",
  music_box: "minecraft:block.note_block.chime",
};

type DuplicateFamily = keyof typeof EFFECT_LABELS;
type JsonRecord = Record<string, unknown>;

interface RegionBehaviorSource {
  id: string;
  type: string;
  config: JsonRecord;
  family: DuplicateFamily;
  triggerId: string | null;
}

function duplicateRegionEffectAdvisories(
  resources: RuntimeResource[],
  candidate: PublishCaptureCandidate,
): PublicationReviewAdvisory[] {
  const regions = resources.filter((resource) => resource.kind === "region");
  const flows = scopedFlowOwners(candidate).filter((owner) => owner.scope === "region");
  const advisories: PublicationReviewAdvisory[] = [];

  for (const flow of flows) {
    const ownerKey = flow.ownerKey;
    const flowKey = `flow:region/${ownerKey}`;
    const region = regions.find(
      (candidate) => stringValue(candidate.body.key) === ownerKey && samePublicationOrigin(candidate.key, flowKey),
    );
    if (!region) continue;
    const ownerLabel = flow.label;
    const compiled = compileReachableScopedFlow(normalizeScopedFlow("region", flow.flow));
    const nodes = records(compiled.nodes);
    const edges = records(compiled.edges);
    for (const behavior of duplicateBehaviorSources(region.body.modules)) {
      const reachable = behavior.triggerId
        ? reachableRuntimeNodes(behavior.triggerId, edges)
        : reachableRuntimeNodesFromStarts(compiled.startNodeIds, edges);
      for (const action of nodes) {
        const actionId = stringValue(action.id);
        const actionType = stringValue(action.nodeType);
        if (!actionId || !actionType || !reachable.has(actionId)) continue;
        if (!duplicatesBehavior(behavior, actionType, recordValue(action.config))) continue;
        const labels = EFFECT_LABELS[behavior.family];
        const triggerId = behavior.triggerId ?? firstTriggerFor(actionId, compiled.startNodeIds, edges);
        advisories.push({
          code: "review.region-duplicate-effect",
          path: `placements.region.${ownerKey}.flow.${actionId}`,
          message: `In the Region “${ownerLabel}”, the Behavior “${labels.behavior}” and the Event Flow action “${labels.action}” can apply the same effect twice. Keep both only if that's intended.`,
          details: {
            family: behavior.family,
            ownerKey,
            ownerLabel,
            triggerId,
            behaviorSource: {
              kind: "region-behavior",
              id: behavior.id,
              type: behavior.type,
              label: labels.behavior,
            },
            actionSource: {
              kind: "event-flow-action",
              id: actionId,
              type: actionType,
              label: labels.action,
            },
          },
        });
      }
    }
  }
  return advisories;
}

function duplicateBehaviorSources(value: unknown): RegionBehaviorSource[] {
  return records(value).flatMap((module): RegionBehaviorSource[] => {
    const id = stringValue(module.id);
    const type = stringValue(module.type);
    if (!id || !type) return [];
    const config = recordValue(module.config);
    if (type === "potion-effects") return [{ id, type, config, family: "potion-effect", triggerId: null }];
    if (type === "ambient-sound") return [{ id, type, config, family: "sound", triggerId: null }];
    return [];
  });
}

function duplicatesBehavior(behavior: RegionBehaviorSource, actionType: string, actionConfig: JsonRecord): boolean {
  if (behavior.family === "potion-effect")
    return (
      actionType === "action.player-effect" &&
      stringValue(actionConfig.effectKey) === `minecraft:${stringValue(behavior.config.effect)}`
    );
  return (
    actionType === "action.player-sound" &&
    stringValue(actionConfig.soundKey) === AMBIENT_SOUND_KEYS[stringValue(behavior.config.sound) ?? ""]
  );
}

function reachableRuntimeNodes(start: string, edges: JsonRecord[]): Set<string> {
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    const source = stringValue(edge.source);
    const target = stringValue(edge.target);
    if (source && target) outgoing.set(source, [...(outgoing.get(source) ?? []), target]);
  }
  const reachable = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    queue.push(...(outgoing.get(current) ?? []));
  }
  return reachable;
}

function reachableRuntimeNodesFromStarts(starts: unknown, edges: JsonRecord[]): Set<string> {
  const result = new Set<string>();
  for (const start of strings(starts)) for (const node of reachableRuntimeNodes(start, edges)) result.add(node);
  return result;
}

function firstTriggerFor(actionId: string, starts: unknown, edges: JsonRecord[]): string | null {
  return strings(starts).find((start) => reachableRuntimeNodes(start, edges).has(actionId)) ?? null;
}

function samePublicationOrigin(left: string, right: string): boolean {
  return publicationOrigin(left) === publicationOrigin(right);
}

function publicationOrigin(key: string): string {
  return key.startsWith("scenario:") ? key.slice(0, key.indexOf("/")) : "direct";
}

function records(value: unknown): JsonRecord[] {
  return Array.isArray(value)
    ? value.filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item))
    : [];
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function recordValue(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function hasUnsettledDelivery(deployment: AcquiredDeployment): boolean {
  return deployment.deliveries.some((delivery) =>
    ["pending", "delivering", "staged", "delivered", "failed"].includes(delivery.status),
  );
}

/** Message stays in the key: distinct placements can share a code and a path like "definition". */
function uniqueDiagnostics(diagnostics: AuthoringResourceDiagnostic[]): AuthoringResourceDiagnostic[] {
  const seen = new Set<string>();
  return diagnostics.filter((diagnostic) => {
    const key = `${diagnostic.code}\0${diagnostic.path}\0${diagnostic.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function missingPresentationDiagnostics(manifest: RuntimeSnapshotManifest): AuthoringResourceDiagnostic[] {
  return manifest.resources
    .filter((resource) => !resource.key.startsWith("scenario:") && resource.kind !== "item")
    .filter((resource) => !publicationResourceHasPresentation(resource))
    .map((resource) => ({
      code: "review.presentation-missing",
      path: `resources.${resource.key}`,
      message: `The resource “${resource.labels?.it ?? resource.key}” has no presentation for Publish yet.`,
      details: { key: resource.key, kind: resource.kind },
    }));
}

function acquisitionSummary(deployment: AcquiredDeployment) {
  const delivery = [...deployment.deliveries].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0] ?? null;
  return {
    publicationId: deployment.id,
    publishedAt: deployment.createdAt.toISOString(),
    actor: {
      kind: deployment.actorKind,
      displayName: deployment.actorDisplayName,
    },
    message: deployment.publicationMessage,
    counts: deployment.reviewCounts,
    delivery: delivery ? { status: delivery.status, updatedAt: delivery.updatedAt.toISOString() } : null,
  };
}

function emptyManifest(): RuntimeSnapshotManifest {
  return {
    formatVersion: 1,
    resources: [],
    assets: [],
    requiredCapabilities: [],
    contentHash: "0".repeat(64),
  };
}
