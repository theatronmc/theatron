import { captureItemMechanicReview } from "@apeyron-engineering/shared-types";
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  RESOURCE_PACK_COMPILER_VERSION,
  finalizeRuntimeSnapshot,
  PUBLICATION_SCOPE,
  runtimeContentItemResource,
  type PublicationScope,
  type PublicationSlice,
  type PublicationState,
  type PublishCaptureCandidate,
  type ResourcePackBuildInput,
  type RuntimeSnapshotManifest,
} from "@apeyron-engineering/shared-types";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { canonicalJson, canonicalRuntimeSnapshotJson } from "@apeyron-engineering/shared-types";
import { createHash } from "node:crypto";
import { UserService } from "../../IDENTITY_MODULE/services/user.service.ts";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { ServerCompositionRepository } from "../database/repositories/server-composition.repository.ts";
import { AcquiredDeploymentRepository } from "../database/repositories/acquired-deployment.repository.ts";
import { DeploymentDeliveryRepository } from "../database/repositories/deployment-delivery.repository.ts";
import { RuntimePublicationRepository, type RepublicationOutcome } from "../database/repositories/runtime-publication.repository.ts";
import type { AcquiredDeployment } from "../database/entities/acquired-deployment.entity.ts";
import { PublishCaptureService, resourcePackArchive } from "./publish-capture.service.ts";
import { ProspectiveRuntimeCompilerService } from "./prospective-runtime-compiler.service.ts";
import { RuntimeCompilationError } from "./runtime-kind-compiler.registry.ts";
import { RuntimeCapabilityPreflightService } from "./runtime-capability-preflight.service.ts";
import type { PublishServerDto } from "../dtos/runtime-publish.dto.ts";
import { PublicationReviewService } from "./publication-review.service.ts";
import { WorldBindingPreflightService } from "./world-binding-preflight.service.ts";
import { ResourcePackInputService } from "./resource-pack-input.service.ts";
import {
  frozenPlayerEmotes,
  lockedFeatureDiagnostics,
  playerEmotesAllowed,
  resourcePackPlanSizeDiagnostic,
} from "./runtime-compilation/feature-gates.ts";
import { buildFailureMessage } from "../domain/resource-pack-build-failure.ts";
import { USAGE_POLICY, type UsagePolicy } from "../../TENANCY_MODULE/limits/tenant-limits.port.ts";
import { CatalogUnlockService } from "./catalog-unlock.service.ts";
import { ServerRuntimeContributorRegistry, type ExtensionLockRef } from "./server-runtime-contributor.registry.ts";
import {
  RUNTIME_DEPLOYMENT_ACQUIRED,
  RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED,
  RESOURCE_PACK_BUILD_REQUESTED,
  RESOURCE_PACK_BUILD_RESOLVED,
  type RuntimeDeploymentAcquiredEvent,
  type RuntimeDeploymentDeliveryRequestedEvent,
  type ResourcePackBuildRequestedEvent,
  type ResourcePackBuildResolvedEvent,
} from "../events/runtime-publication.events.ts";

const COMPILER_VERSION = "runtime-snapshot-v1";

@Injectable()
export class RuntimePublishService {
  constructor(
    private readonly compositions: ServerCompositionRepository,
    private readonly capture: PublishCaptureService,
    private readonly compiler: ProspectiveRuntimeCompilerService,
    private readonly capabilityPreflight: RuntimeCapabilityPreflightService,
    private readonly publications: RuntimePublicationRepository,
    private readonly acquisitions: AcquiredDeploymentRepository,
    private readonly deliveries: DeploymentDeliveryRepository,
    private readonly reviews: PublicationReviewService,
    private readonly worldBindings: WorldBindingPreflightService,
    private readonly tenantContext: TenantContextService,
    private readonly users: UserService,
    private readonly servers: ServerRepository,
    private readonly events: EventEmitter2,
    private readonly resourcePackInputs: ResourcePackInputService,
    @Inject(USAGE_POLICY) private readonly limits: UsagePolicy,
    private readonly unlocks: CatalogUnlockService,
    private readonly contributors: ServerRuntimeContributorRegistry,
  ) {}

  async publish(serverId: string, input: PublishServerDto) {
    const scope = input.scope ?? input.review.scope ?? PUBLICATION_SCOPE.ALL;
    if (input.scope && input.review.scope && input.scope !== input.review.scope) {
      throw new ConflictException("The publication scope does not match the review.");
    }
    const existing = await this.acquisitions.findByServerIdempotencyKey(
      serverId,
      input.idempotencyKey,
    );
    if (existing) {
      return this.idempotentResult(serverId, existing, input, scope);
    }
    const review = await this.reviews.preview(serverId);
    if (review.review.sourceHash !== input.review.sourceHash) {
      throw new ConflictException(
        "The saved draft changed after the review. Refresh Publish and check the new changes.",
      );
    }
    if (
      review.review.candidateContentHash !== input.review.candidateContentHash
    ) {
      throw new ConflictException(
        "The content to publish changed after the review (available worlds, plan or workspace packs). Refresh Publish before trying again.",
      );
    }
    if (review.review.activeContentHash !== input.review.activeContentHash) {
      throw new ConflictException(
        "The version live in game changed after the review. Refresh Publish before trying again.",
      );
    }
    if (review.review.activeDeploymentId !== input.review.activeDeploymentId) {
      throw new ConflictException(
        "The version live in game changed after the review. Refresh Publish before trying again.",
      );
    }
    if (scope === PUBLICATION_SCOPE.RESOURCE_PACK) {
      return this.publishScopedResourcePack(serverId, input, review);
    }
    if (review.alreadyAccepted) {
      const raced = await this.acquisitions.findByServerIdempotencyKey(
        serverId,
        input.idempotencyKey,
      );
      if (raced) return this.idempotentResult(serverId, raced, input, scope);
    }
    if (review.noGameplayChange || review.alreadyAccepted) {
      throw new UnprocessableEntityException(
        "There are no new saved changes to publish.",
      );
    }
    if (!review.publishable) {
      throw new UnprocessableEntityException({
        message:
          review.diagnostics[0]?.message ??
          "This draft cannot be published.",
        diagnostics: review.diagnostics,
        capabilityPreflight: review.capabilityPreflight,
      });
    }

    const composition =
      (await this.compositions.findByServerId(serverId)) ??
      (await this.compositions.createForServerId(serverId));
    if (!composition) throw new NotFoundException("Server not found");

    const captured = await this.capture.capture(composition.id);
    if (captured.sourceHash !== input.review.sourceHash) {
      throw new ConflictException(
        "The saved draft changed during publication. Refresh the review and try again.",
      );
    }
    const worldBindings = await this.worldBindings.reconcile(
      serverId,
      captured,
    );
    if (worldBindings.diagnostics.length > 0) {
      throw new UnprocessableEntityException({
        message: worldBindings.diagnostics[0]?.message,
        diagnostics: worldBindings.diagnostics,
      });
    }
    const candidate = worldBindings.candidate;
    const compiled = await this.compile(serverId, candidate);
    if (compiled.packDiagnostics.length > 0) {
      throw new UnprocessableEntityException({
        message: compiled.packDiagnostics[0]!.message,
        diagnostics: compiled.packDiagnostics,
      });
    }
    const manifest = compiled.manifest;
    if (manifest.contentHash !== input.review.candidateContentHash) {
      throw new ConflictException(
        "The content to publish changed during publication (available worlds, plan or workspace packs). Refresh the review and try again.",
      );
    }
    const capabilityPreflight = await this.capabilityPreflight.check(
      serverId,
      manifest.requiredCapabilities,
    );
    if (capabilityPreflight.status === "missing_capabilities") {
      throw new UnprocessableEntityException({
        message: "The server is not compatible with all the saved changes.",
        capabilityPreflight,
      });
    }
    const canonicalJson = canonicalRuntimeSnapshotJson(manifest);
    const userId = this.tenantContext.getUserId();
    if (!userId)
      throw new NotFoundException("Publication author not found");
    const actor = await this.users.findByIdOrThrow(userId);
    const recorded = await this.publications.record({
      serverId,
      idempotencyKey: input.idempotencyKey,
      review: input.review,
      compilerVersion: COMPILER_VERSION,
      manifest,
      canonicalJson,
      sizeBytes: String(new TextEncoder().encode(canonicalJson).byteLength),
      actorUserId: actor.id,
      actorDisplayName: actor.name,
      message: input.message?.trim() || null,
      reviewCounts: review.diff.counts,
      flowBookReview: candidate.flowBook ?? null,
      verifySourceHash: async (manager) => {
        const recaptured = await this.capture.captureInTransaction(manager, composition.id);
        if (!recaptured.publishable || recaptured.diagnostics.length > 0) {
          throw new UnprocessableEntityException({
            message: recaptured.diagnostics[0]?.message ?? "The draft can no longer be published.",
            diagnostics: recaptured.diagnostics,
          });
        }
        // Re-resolved in the recording transaction (ADR-0116 §6): a plan change committed after
        // the review is seen here and refuses the record. The transaction is SERIALIZABLE, so a
        // change committing later is ordered after this publish, as if the publish came first.
        const locked = await lockedFeatureDiagnostics(recaptured, () => this.limits.gatedValues(manager));
        if (locked.length > 0) {
          throw new UnprocessableEntityException({ message: locked[0]!.message, diagnostics: locked });
        }
        // The emote decision stamped at compile time must still be the tenant's plan here.
        const stamped = frozenPlayerEmotes(manifest);
        if (stamped !== null && stamped !== playerEmotesAllowed(await this.limits.workspaceValues(manager))) {
          throw new ConflictException("The workspace's plan changed during publication. Refresh the review and try again.");
        }
        const unowned = await this.unlocks.draftDiagnostics(recaptured, compiled.clipIds, manager);
        if (unowned.length > 0) {
          throw new UnprocessableEntityException({ message: unowned[0]!.message, diagnostics: unowned });
        }
        return recaptured.sourceHash;
      },
      exactTarget: compiled.exactTarget,
      presentationInputHash: compiled.presentationInputHash,
      resourcePackBuildInput: compiled.resourcePackBuildInput,
      // The limit the review's estimate used: the build is held to the same one.
      resourcePackMaxArtifactBytes: compiled.resourcePackBuildInput ? compiled.resourcePackMaxArtifactBytes : null,
      publicationScope: PUBLICATION_SCOPE.ALL,
      publicationState: publicationStateFor(candidate, {
        catalog: this.unlocks.references(candidate, compiled.clipIds),
        presentationInputHash: compiled.presentationInputHash,
        resourcePackBuildInput: compiled.resourcePackBuildInput,
      }),
      // Recompiled with the holdings read on the recording transaction: a pack bought or refunded
      // since the compile changes the Gesture clips, hence the presentation hash (Sprint 150).
      verifyPresentationBinding: (manager) =>
        this.compiler.matchesPresentationBinding(serverId, candidate, {
          exactTarget: compiled.exactTarget,
          presentationInputHash: compiled.presentationInputHash,
        }, manager),
    });
    await this.emitPublicationEvents(recorded);

    return {
      idempotent: recorded.idempotent,
      sourceHash: candidate.sourceHash,
      publication: {
        status: "accepted",
      },
      runtimeSnapshot: {
        contentHash: recorded.runtimeSnapshot.contentHash,
        formatVersion: recorded.runtimeSnapshot.formatVersion,
      },
      runtime: {
        status: "not_applied",
        activeDeploymentId: null,
      },
      capabilityPreflight,
      acquiredDeployment: {
        id: recorded.acquiredDeployment.id,
        compilerVersion: recorded.acquiredDeployment.compilerVersion,
        createdAt: recorded.acquiredDeployment.createdAt.toISOString(),
        actor: { kind: "human", displayName: actor.name },
        message: recorded.acquiredDeployment.publicationMessage,
        counts: recorded.acquiredDeployment.reviewCounts,
      },
      delivery: {
        id: recorded.delivery.id,
        status: recorded.delivery.status,
        requestedAt: recorded.delivery.requestedAt.toISOString(),
      },
    };
  }

  private async idempotentResult(
    serverId: string,
    existing: AcquiredDeployment,
    input: PublishServerDto,
    scope: PublicationScope,
  ) {
    if (
      input.review.sourceHash !== existing.sourceHash ||
      (scope === PUBLICATION_SCOPE.ALL && input.review.candidateContentHash !== existing.runtimeSnapshot.contentHash) ||
      input.review.activeContentHash !== existing.activeBaselineContentHash ||
      input.review.activeDeploymentId !== existing.activeBaselineDeploymentId
      || scope !== existing.publicationScope
      || (scope !== PUBLICATION_SCOPE.ALL && input.review.scopeSourceHash !== existing.publicationState.slices[scope]?.sourceHash)
    ) {
      throw new ConflictException(
        "This publication key was already used for a different review.",
      );
    }
    // A scoped successor is built from the latest ACCEPTED deployment, not merely the active
    // one. If another acceptance has since become the head, this idempotency key no longer
    // proves the same baseline was preserved — replaying its stored result could silently drop
    // the newer accepted content. Require a fresh publish instead of trusting the stale record.
    if (scope !== PUBLICATION_SCOPE.ALL) {
      const head = await this.acquisitions.findLatestByServer(serverId);
      if (head?.id !== existing.id) {
        throw new ConflictException(
          "Another publication was accepted in the meantime. Refresh the review and try again.",
        );
      }
    }
    const delivery = [...existing.deliveries].sort(
      (a, b) => b.requestedAt.getTime() - a.requestedAt.getTime(),
    )[0];
    const applied = delivery?.status === "applied";
    return {
      idempotent: true,
      sourceHash: existing.sourceHash,
      publication: { status: "accepted" },
      runtimeSnapshot: {
        contentHash: existing.runtimeSnapshot.contentHash,
        formatVersion: existing.runtimeSnapshot.formatVersion,
      },
      runtime: {
        status: applied ? "applied" : "not_applied",
        activeDeploymentId: applied ? existing.id : null,
      },
      capabilityPreflight: { status: "unknown" },
      acquiredDeployment: {
        id: existing.id,
        compilerVersion: existing.compilerVersion,
        createdAt: existing.createdAt.toISOString(),
        actor: {
          kind: existing.actorKind,
          displayName: existing.actorDisplayName,
        },
        message: existing.publicationMessage,
        counts: existing.reviewCounts,
      },
      delivery: delivery
        ? {
            id: delivery.id,
            status: delivery.status,
            requestedAt: delivery.requestedAt.toISOString(),
          }
        : null,
    };
  }

  private async publishScopedResourcePack(
    serverId: string,
    input: PublishServerDto,
    review: Awaited<ReturnType<PublicationReviewService["preview"]>>,
  ) {
    const scopeSourceHash = input.review.scopeSourceHash;
    const reviewedScopeHash = review.review.scopeSourceHash;
    if (!scopeSourceHash || scopeSourceHash !== reviewedScopeHash) {
      throw new ConflictException("The resource pack changed after the review. Refresh and try again.");
    }
    const scopeReview = review.scopes?.[PUBLICATION_SCOPE.RESOURCE_PACK];
    if (!scopeReview?.changed) {
      throw new UnprocessableEntityException("There are no new resource pack changes to publish.");
    }
    if (!scopeReview.publishable) {
      throw new UnprocessableEntityException({
        message: scopeReview.diagnostics[0]?.message ?? "This resource pack cannot be published.",
        diagnostics: scopeReview.diagnostics,
      });
    }
    const composition =
      (await this.compositions.findByServerId(serverId)) ??
      (await this.compositions.createForServerId(serverId));
    if (!composition) throw new NotFoundException("Server not found");
    const captured = await this.capture.capture(composition.id);
    if (captured.sourceHash !== input.review.sourceHash) {
      throw new ConflictException("The saved draft changed during publication. Refresh the review and try again.");
    }
    const latest = await this.acquisitions.findLatestByServer(serverId);
    if (latest && Object.keys(latest.publicationState?.slices ?? {}).length === 0) {
      throw new UnprocessableEntityException(
        "The earlier history does not identify the accepted scopes. Run a full publication first.",
      );
    }
    const scoped = await this.resourcePackInputs.scopedBuildInput({
      previous: latest?.resourcePackBuild?.buildInput ?? null,
      previousTarget: latest?.exactTarget ?? null,
      hasBaseline: latest !== null,
      archive: resourcePackArchive(captured),
      compilerVersion: RESOURCE_PACK_COMPILER_VERSION,
      resolvePlan: () => this.compiler.resolveScopedResourcePackPlan(serverId, latest?.runtimeSnapshot.manifest ?? null),
    });
    if (scoped.targetUnavailable) {
      throw new UnprocessableEntityException(
        "The server does not yet have an exact release compatible with the resource pack.",
      );
    }
    const { buildInput, exactTarget } = scoped;
    // Measured on the pack this publication builds — the same bytes its review measured.
    const maxArtifactBytes = (await this.limits.workspaceValues())["resource-pack.max-bytes"];
    const planSize = buildInput ? resourcePackPlanSizeDiagnostic(buildInput, maxArtifactBytes) : null;
    if (planSize) {
      throw new UnprocessableEntityException({ message: planSize.message, diagnostics: [planSize] });
    }
    const manifest = latest
      ? await mergeResourcePackManifest(
          latest.runtimeSnapshot.manifest,
          latest.resourcePackBuild?.buildInput ?? null,
          buildInput,
          latest.publicationState?.slices?.[PUBLICATION_SCOPE.RESOURCE_PACK] ?? null,
        )
      : await finalizeRuntimeSnapshot({ resources: [], assets: [], requiredCapabilities: [] });
    const state: PublicationState = {
      version: 1,
      itemMechanicReview: latest?.publicationState?.itemMechanicReview,
      catalog: latest ? latest.publicationState.catalog : { items: [], skinKeys: [], clipIds: [] },
      slices: {
        ...(latest?.publicationState?.slices ?? {}),
        [PUBLICATION_SCOPE.RESOURCE_PACK]: {
          scope: PUBLICATION_SCOPE.RESOURCE_PACK,
          sourceHash: scopeSourceHash,
          runtimeResourceKeys: [
            ...(buildInput?.contentResources ?? []).map((resource) => resource.key),
            ...(buildInput?.hudResources ?? []).map((resource) => resource.key),
          ],
          runtimeAssetHashes: (buildInput?.assets ?? [])
            .filter((asset) => asset.kind !== "base-pack")
            .map((asset) => asset.sha256),
          requiredCapabilities: [],
          presentationInputHash: buildInput?.presentationInputHash ?? "0".repeat(64),
        },
      },
    };
    const actorId = this.tenantContext.getUserId();
    if (!actorId) throw new NotFoundException("Publication author not found");
    const actor = await this.users.findByIdOrThrow(actorId);
    const recorded = await this.publications.record({
      serverId,
      idempotencyKey: input.idempotencyKey,
      review: {
        ...input.review,
        scope: PUBLICATION_SCOPE.RESOURCE_PACK,
        candidateContentHash: manifest.contentHash,
      },
      compilerVersion: COMPILER_VERSION,
      manifest,
      canonicalJson: canonicalRuntimeSnapshotJson(manifest),
      sizeBytes: String(new TextEncoder().encode(canonicalRuntimeSnapshotJson(manifest)).byteLength),
      actorUserId: actor.id,
      actorDisplayName: actor.name,
      message: input.message?.trim() || null,
      reviewCounts: { added: 0, modified: 0, removed: 0 },
      flowBookReview: latest?.flowBookReview ?? null,
      exactTarget: buildInput?.exactTarget ?? exactTarget ?? "paper-1.21.4",
      presentationInputHash: buildInput?.presentationInputHash ?? "0".repeat(64),
      resourcePackBuildInput: buildInput,
      resourcePackMaxArtifactBytes: buildInput ? maxArtifactBytes : null,
      publicationScope: PUBLICATION_SCOPE.RESOURCE_PACK,
      publicationState: state,
      baselineAcquiredDeploymentId: latest?.id ?? null,
      verifySourceHash: async (manager) => {
        const recaptured = await this.capture.captureInTransaction(manager, composition.id);
        if (latest) await this.unlocks.assertBaseline(latest.publicationState, manager);
        return recaptured.sourceHash;
      },
      verifyPresentationBinding: async () => {
        if (!buildInput) return true;
        const plan = await this.compiler.resolveScopedResourcePackPlan(serverId, latest?.runtimeSnapshot.manifest ?? null);
        return plan?.exactTarget === buildInput.exactTarget &&
          plan.modulePlanHash === buildInput.modulePlanHash;
      },
    });
    await this.emitPublicationEvents(recorded);
    return {
      idempotent: recorded.idempotent,
      sourceHash: captured.sourceHash,
      publication: { status: "accepted", scope: PUBLICATION_SCOPE.RESOURCE_PACK },
      runtimeSnapshot: { contentHash: recorded.runtimeSnapshot.contentHash, formatVersion: recorded.runtimeSnapshot.formatVersion },
      runtime: { status: "not_applied", activeDeploymentId: null },
      capabilityPreflight: { status: "unknown" },
      acquiredDeployment: {
        id: recorded.acquiredDeployment.id,
        compilerVersion: recorded.acquiredDeployment.compilerVersion,
        createdAt: recorded.acquiredDeployment.createdAt.toISOString(),
        actor: { kind: "human", displayName: actor.name },
        message: recorded.acquiredDeployment.publicationMessage,
        counts: recorded.acquiredDeployment.reviewCounts,
      },
      delivery: {
        id: recorded.delivery.id,
        status: recorded.delivery.status,
        requestedAt: recorded.delivery.requestedAt.toISOString(),
      },
    };
  }

  async retry(serverId: string, publicationId: string) {
    const acquisition = await this.acquisitions.findById(publicationId);
    if (!acquisition || acquisition.serverId !== serverId) {
      throw new NotFoundException("Publication not found");
    }
    const latestPublication =
      await this.acquisitions.findLatestByServer(serverId);
    if (latestPublication?.id !== acquisition.id) {
      throw new ConflictException(
        "A newer publication exists: retrying this delivery would restore outdated content.",
      );
    }
    // A delivery waits on its pack: retrying it cannot help a pack whose build failed for good.
    const build = latestPublication.resourcePackBuild;
    if (build?.status === "failed") throw new ConflictException(buildFailureMessage(build));
    const latest = [...acquisition.deliveries].sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
    )[0];
    if (!latest || latest.status !== "failed") {
      throw new ConflictException(
        "You can only retry a failed delivery.",
      );
    }
    const delivery = await this.deliveries.retryLatestFailed({
      serverId,
      acquiredDeploymentId: acquisition.id,
      verifyBaseline: (state, manager) => this.unlocks.assertBaseline(state, manager),
    });
    if (!delivery) {
      throw new ConflictException(
        "You can only retry a failed delivery.",
      );
    }
    await this.events.emitAsync(RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED, {
      tenantId: acquisition.tenantId,
      serverId,
      acquiredDeploymentId: acquisition.id,
      runtimeSnapshotContentHash: acquisition.runtimeSnapshot.contentHash,
      deliveryId: delivery.id,
      status: "pending",
    } satisfies RuntimeDeploymentDeliveryRequestedEvent);
    return {
      publicationId: acquisition.id,
      delivery: {
        status: delivery.status,
        requestedAt: delivery.requestedAt.toISOString(),
      },
    };
  }

  async reconcile(serverId: string) {
    if (!(await this.servers.findById(serverId)))
      throw new NotFoundException("Server not found");
    const active = await this.acquisitions.findActiveByServer(serverId);
    if (!active)
      throw new ConflictException(
        "There is no active publication to restore.",
      );
    const delivery = await this.deliveries.reconcileLatestApplied({
      serverId,
      acquiredDeploymentId: active.id,
      verifyBaseline: (state, manager) => this.unlocks.assertBaseline(state, manager),
    });
    if (!delivery) {
      throw new ConflictException(
        "The active publication cannot be reconciled while a delivery is in progress.",
      );
    }
    await this.events.emitAsync(RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED, {
      tenantId: active.tenantId,
      serverId,
      acquiredDeploymentId: active.id,
      runtimeSnapshotContentHash: active.runtimeSnapshot.contentHash,
      deliveryId: delivery.id,
      status: "pending",
    } satisfies RuntimeDeploymentDeliveryRequestedEvent);
    return {
      publicationId: active.id,
      deliveryId: delivery.id,
      status: "pending" as const,
    };
  }

  /**
   * Republishes the live publication from its own published manifest, never the draft (owner Q26): each runtime
   * contributor re-binds its resources to `expectedLock`, the installation the server's plugin confirmed it runs, and
   * the result is recorded as a new immutable publication by the platform and delivered like any other. The lock is
   * compared on the recording transaction, under the server lock: another one found there is `superseded` (its own
   * ready report decides). Runs without a request: the caller opens the tenant frame. `skipped` when there is no live
   * publication or a newer one is accepted, `current` when nothing needs re-binding, `failed` (nothing recorded) with
   * the contributors' reasons.
   */
  async republishLive(serverId: string, reason: LiveRepublishReason, expectedLock: ExtensionLockRef): Promise<LiveRepublishResult> {
    const active = await this.acquisitions.findActiveByServer(serverId);
    if (!active) return { status: "skipped", reason: "no-live" };
    const latest = await this.acquisitions.findLatestByServer(serverId);
    if (latest && latest.id !== active.id) return { status: "skipped", reason: "newer-accepted", latestId: latest.id };
    const live = active.runtimeSnapshot.manifest;
    const outcome = await this.publications.recordRepublication({
      serverId,
      baseline: active,
      // One republication per live baseline: a second attempt finds it, a later baseline gets its own.
      idempotencyKey: `${reason.code}:${active.id}`,
      actorUserId: reason.actorUserId,
      actorDisplayName: PLATFORM_ACTOR_NAME,
      message: reason.message,
      rebuild: async (manager) => {
        const rebound = await this.contributors.rebind(serverId, live, { manager, expectedLock });
        if (rebound.status !== "rebound") return rebound;
        const diagnostics = await this.unlocks.baselineDiagnostics(active.publicationState, manager);
        if (diagnostics.length) return { status: "failed", diagnostics };
        return {
          status: "rebound",
          manifest: await finalizeRuntimeSnapshot({ resources: rebound.resources, assets: live.assets, requiredCapabilities: live.requiredCapabilities }),
          sourceHash: republicationSourceHash(active, rebound.sources),
        };
      },
    });
    if (outcome.status !== "recorded") return outcome;
    await this.emitPublicationEvents(outcome.recorded);
    return { status: "republished", acquiredDeploymentId: outcome.recorded.acquiredDeployment.id };
  }

  private async compile(
    serverId: string,
    candidate: Awaited<ReturnType<PublishCaptureService["capture"]>>,
  ) {
    try {
      return await this.compiler.compile(serverId, candidate);
    } catch (error) {
      if (error instanceof RuntimeCompilationError) {
        throw new UnprocessableEntityException({
          message: error.message,
          diagnostics: error.diagnostics,
        });
      }
      throw error;
    }
  }

  private async emitPublicationEvents(
    recorded: Awaited<ReturnType<RuntimePublicationRepository["record"]>>,
  ): Promise<void> {
    if (recorded.idempotent) return;
    const acquired = {
      tenantId: recorded.acquiredDeployment.tenantId,
      serverId: recorded.acquiredDeployment.serverId,
      acquiredDeploymentId: recorded.acquiredDeployment.id,
      runtimeSnapshotContentHash: recorded.runtimeSnapshot.contentHash,
    } satisfies RuntimeDeploymentAcquiredEvent;
    await this.events.emitAsync(RUNTIME_DEPLOYMENT_ACQUIRED, acquired);
    // A delivery recorded as failed (its reused pack build failed for good) is not requested.
    if (recorded.delivery.status === "pending") {
      await this.events.emitAsync(RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED, {
        ...acquired,
        deliveryId: recorded.delivery.id,
        status: "pending",
      } satisfies RuntimeDeploymentDeliveryRequestedEvent);
    }
    if (recorded.resourcePackBuild && recorded.resourcePackBuildResult) {
      await this.events.emitAsync(RESOURCE_PACK_BUILD_RESOLVED, {
        exactTarget: recorded.resourcePackBuild.exactTarget,
        result: recorded.resourcePackBuildResult,
      } satisfies ResourcePackBuildResolvedEvent);
    }
    if (recorded.resourcePackBuild?.status === "pending") {
      await this.events.emitAsync(RESOURCE_PACK_BUILD_REQUESTED, {
        tenantId: recorded.resourcePackBuild.tenantId,
        buildId: recorded.resourcePackBuild.id,
        attempt: recorded.resourcePackBuild.attemptCount,
      } satisfies ResourcePackBuildRequestedEvent);
    }
  }
}

/**
 * Why the platform republishes: `code` is recorded as the idempotency key's prefix, `message` is the history line,
 * `actorUserId` the caller's platform audit identity (not a user; the column has no foreign key).
 */
export interface LiveRepublishReason {
  code: string;
  message: string;
  actorUserId: string;
}

export type LiveRepublishResult =
  | { status: "republished"; acquiredDeploymentId: string }
  | { status: "skipped"; reason: "no-live" | "already-recorded" }
  /** A newer publication is accepted and not live: it decides what runs next, whatever lock it was built for. */
  | { status: "skipped"; reason: "newer-accepted"; latestId?: string }
  | Exclude<RepublicationOutcome, { status: "recorded" | "skipped" }>;

/**
 * A republication's provenance: the live gameplay source it restates (its `all` slice, which a pack-only publication
 * carries over) and the contributors' re-bound sources. Not a draft capture's hash: the live projection is not stored,
 * and the draft may have moved on since.
 */
function republicationSourceHash(baseline: AcquiredDeployment, sources: unknown[]): string {
  return createHash("sha256").update(canonicalJson({
    republicationOf: baseline.publicationState?.slices?.[PUBLICATION_SCOPE.ALL]?.sourceHash ?? baseline.sourceHash,
    serverModules: sources,
  })).digest("hex");
}

/** The name shown for a publication the platform recorded (actor kind `system`). */
const PLATFORM_ACTOR_NAME = "Theatron";

function publicationStateFor(
  candidate: PublishCaptureCandidate,
  presentation: {
    catalog: PublicationState["catalog"];
    presentationInputHash: string;
    resourcePackBuildInput: ResourcePackBuildInput | null;
  },
): PublicationState {
  const slices = Object.fromEntries(
    (candidate.publicationSlices ?? []).map((slice) => [slice.scope, slice]),
  );
  const pack = slices[PUBLICATION_SCOPE.RESOURCE_PACK];
  if (pack) {
    pack.runtimeResourceKeys = [
      ...(presentation.resourcePackBuildInput?.contentResources ?? []).map((resource) => resource.key),
      ...(presentation.resourcePackBuildInput?.hudResources ?? []).map((resource) => resource.key),
    ];
    pack.runtimeAssetHashes = (presentation.resourcePackBuildInput?.assets ?? [])
      .filter((asset) => asset.kind !== "base-pack")
      .map((asset) => asset.sha256);
    pack.requiredCapabilities = [];
    pack.presentationInputHash = presentation.presentationInputHash;
  }
  slices[PUBLICATION_SCOPE.ALL] = {
    scope: PUBLICATION_SCOPE.ALL,
    sourceHash: candidate.sourceHash,
    runtimeResourceKeys: [],
    runtimeAssetHashes: [],
    requiredCapabilities: [],
    presentationInputHash: presentation.presentationInputHash,
  };
  return { version: 1, slices, catalog: presentation.catalog, itemMechanicReview: captureItemMechanicReview(candidate) };
}

export async function mergeResourcePackManifest(
  baseline: RuntimeSnapshotManifest,
  previousBuild: ResourcePackBuildInput | null,
  nextBuild: ResourcePackBuildInput | null,
  previousSlice: PublicationSlice | null,
): Promise<RuntimeSnapshotManifest> {
  const previousResourceKeys = new Set([
    ...(previousBuild?.contentResources ?? []).map((resource) => resource.key),
    ...(previousBuild?.hudResources ?? []).map((resource) => resource.key),
    ...(previousSlice?.runtimeResourceKeys ?? []),
  ]);
  const previousAssetHashes = new Set(
    (previousBuild?.assets ?? [])
      .filter((asset) => asset.kind !== "base-pack")
      .map((asset) => asset.sha256),
  );
  for (const hash of previousSlice?.runtimeAssetHashes ?? []) previousAssetHashes.add(hash);
  const presentationInputHash = nextBuild?.presentationInputHash;
  const resources = baseline.resources
    .filter((resource) => !previousResourceKeys.has(resource.key))
    // The Gesture bundle keeps the emote decision its full publication froze: only a publication
    // the tenant reviewed changes it (ADR-0116 §6), and this one reviews the pack alone.
    .map((resource) => {
      if (!presentationInputHash ||
        (resource.kind !== "theatron:content.item" && resource.kind !== "theatron:hud.definition" &&
          resource.kind !== "theatron:gesture.bundle")) {
        return resource;
      }
      return { ...resource, body: { ...resource.body, presentationInputHash } };
    });
  const assets = baseline.assets.filter((asset) => !previousAssetHashes.has(asset.hash));
  const previousCapabilities = new Set([
    ...(previousBuild?.contentResources ?? []).flatMap((resource) => resource.requiredCapabilities ?? []),
    ...(previousBuild?.hudResources ?? []).flatMap((resource) => resource.requiredCapabilities ?? []),
  ]);
  if (nextBuild) {
    resources.push(
      ...nextBuild.contentResources.map(runtimeContentItemResource),
      ...nextBuild.hudResources,
    );
    assets.push(
      ...nextBuild.assets
        .filter((asset) => asset.kind !== "base-pack")
        .map((asset) => ({
          hash: asset.sha256,
          mediaType: asset.mediaType,
          sizeBytes: asset.sizeBytes,
          ...(asset.logicalPath ? { logicalPath: asset.logicalPath } : {}),
        })),
    );
  }
  // Drop capabilities that were only ever contributed by the previous base-pack's own
  // content/HUD resources and are no longer contributed by anything surviving the merge —
  // otherwise a removed presentation resource leaves an orphan capability requirement behind.
  const survivingCapabilities = new Set(resources.flatMap((resource) => resource.requiredCapabilities ?? []));
  const requiredCapabilities = baseline.requiredCapabilities.filter(
    (capability) => !previousCapabilities.has(capability) || survivingCapabilities.has(capability),
  );
  return finalizeRuntimeSnapshot({
    resources,
    assets,
    requiredCapabilities,
  });
}
