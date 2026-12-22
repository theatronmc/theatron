import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager, In, QueryFailedError } from "typeorm";
import { catalogChanged } from "engine/modules/authoring/domain/catalog-locks.ts";
import {
  canonicalJson,
  canonicalRuntimeSnapshotJson,
  resourcePackBuildIdentity,
} from "@apeyron-engineering/shared-types";
import {
  buildFailedForGood,
  buildFailureMessage,
  PLAN_SIZE_FAILURE,
} from "engine/modules/authoring/domain/resource-pack-build-failure.ts";
import type {
  AuthoringResourceDiagnostic,
  CapturedFlowBook,
  PublicationChangeCounts,
  PublicationReviewToken,
  PublicationScope,
  PublicationState,
  RuntimeSnapshotManifest,
  ResourcePackBuildInput,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "engine/modules/tenancy";
import { Server } from "engine/modules/core";
import { RuntimeSnapshot } from "engine/modules/authoring/database/entities/runtime-snapshot.entity.ts";
import {
  AcquiredDeployment,
  type PublicationActorKind,
} from "engine/modules/authoring/database/entities/acquired-deployment.entity.ts";
import { ResourcePackBuild } from "engine/modules/authoring/database/entities/resource-pack-build.entity.ts";
import {
  DEPLOYMENT_DELIVERY_STATUS,
  DeploymentDelivery,
} from "engine/modules/authoring/database/entities/deployment-delivery.entity.ts";

export interface RecordedRuntimePublication {
  runtimeSnapshot: RuntimeSnapshot;
  acquiredDeployment: AcquiredDeployment;
  delivery: DeploymentDelivery;
  idempotent: boolean;
  resourcePackBuild: ResourcePackBuild | null;
  resourcePackBuildResult: "created" | "build_reuse" | "artifact_reuse" | null;
}

/** What a republication's `rebuild` found, on the recording transaction. */
export type RepublicationRebuild =
  | { status: "rebound"; manifest: RuntimeSnapshotManifest; sourceHash: string }
  | { status: "current" }
  | { status: "superseded" }
  | { status: "failed"; diagnostics: AuthoringResourceDiagnostic[] };

export type RepublicationOutcome =
  | { status: "recorded"; recorded: RecordedRuntimePublication }
  | { status: "skipped"; reason: "already-recorded" | "newer-accepted" }
  | Exclude<RepublicationRebuild, { status: "rebound" }>;

const MAX_SERIALIZATION_ATTEMPTS = 3;

@Injectable()
export class RuntimePublicationRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantCtx: TenantContextService,
  ) {}

  async record(input: {
    serverId: string;
    idempotencyKey: string;
    review: PublicationReviewToken;
    compilerVersion: string;
    manifest: RuntimeSnapshotManifest;
    canonicalJson: string;
    sizeBytes: string;
    actorUserId: string;
    actorDisplayName: string;
    message: string | null;
    reviewCounts: PublicationChangeCounts;
    flowBookReview?: CapturedFlowBook | null;
    exactTarget: AcquiredDeployment["exactTarget"];
    presentationInputHash: string;
    resourcePackBuildInput: ResourcePackBuildInput | null;
    /** The tenant's `resource-pack.max-bytes`, stored on the build and part of its identity. */
    resourcePackMaxArtifactBytes: number | null;
    publicationScope?: PublicationScope;
    publicationState?: PublicationState;
    /** The accepted head used to build a scoped successor, checked after the publication lock. */
    baselineAcquiredDeploymentId?: string | null;
    verifySourceHash: (manager: EntityManager) => Promise<string>;
    /** The pack still builds what was reviewed: the server's target and the tenant's Gesture clips, read on `manager`. */
    verifyPresentationBinding: (manager: EntityManager) => Promise<boolean>;
  }): Promise<RecordedRuntimePublication> {
    const tenantId = this.tenantCtx.requireTenantId();
    const publicationScope = input.publicationScope ?? "all";
    const publicationState = input.publicationState ?? { version: 1 as const, slices: {} };
    const buildIdentity = input.resourcePackBuildInput
      ? await resourcePackBuildIdentity(input.resourcePackBuildInput, {
          maxArtifactBytes: input.resourcePackMaxArtifactBytes,
        })
      : null;
    for (let attempt = 1; attempt <= MAX_SERIALIZATION_ATTEMPTS; attempt++) {
      try {
        return await this.dataSource.transaction("SERIALIZABLE", async (manager) => {
          await this.lockServer(manager, tenantId, input.serverId);
          await this.lockAuthoringRows(manager, tenantId, input.serverId);
          if (!(await input.verifyPresentationBinding(manager))) {
            throw new ConflictException(
              "The server target or the workspace packages changed during publication. Refresh the review and try again.",
            );
          }
          await this.assertActiveBaseline(manager, tenantId, input);
          if (input.baselineAcquiredDeploymentId !== undefined) {
            await this.assertLatestAcceptedBaseline(
              manager,
              tenantId,
              input.serverId,
              input.baselineAcquiredDeploymentId,
            );
          }
          if ((await input.verifySourceHash(manager)) !== input.review.sourceHash) {
            throw new ConflictException(
              "The saved draft changed during publication. Refresh the review and try again.",
            );
          }
          const existing = await manager.findOne(AcquiredDeployment, {
            where: {
              tenantId,
              serverId: input.serverId,
              idempotencyKey: input.idempotencyKey,
            },
            relations: {
              runtimeSnapshot: true,
              deliveries: true,
              resourcePackBuild: true,
            },
            order: { deliveries: { requestedAt: "DESC" } },
          });
          if (existing) {
            if (
              existing.sourceHash !== input.review.sourceHash ||
              existing.runtimeSnapshot.contentHash !== input.manifest.contentHash ||
              existing.activeBaselineContentHash !== input.review.activeContentHash ||
              existing.activeBaselineDeploymentId !== input.review.activeDeploymentId ||
              existing.exactTarget !== input.exactTarget ||
              existing.presentationInputHash !== input.presentationInputHash ||
              existing.publicationScope !== publicationScope ||
              canonicalJson(existing.publicationState) !== canonicalJson(publicationState)
            ) {
              throw new ConflictException("This publication key was already used for different content.");
            }
            const delivery =
              existing.deliveries[0] ??
              (await manager.save(
                DeploymentDelivery,
                manager.create(DeploymentDelivery, {
                  tenantId,
                  serverId: input.serverId,
                  acquiredDeploymentId: existing.id,
                  attemptCount: 0,
                  ...this.deliveryStateFor(existing.resourcePackBuild),
                }),
              ));
            return {
              runtimeSnapshot: existing.runtimeSnapshot,
              acquiredDeployment: existing,
              delivery,
              idempotent: true,
              resourcePackBuild: existing.resourcePackBuild ?? null,
              resourcePackBuildResult: null,
            };
          }

          return this.acquire(manager, tenantId, input, buildIdentity);
        });
      } catch (error) {
        if (!isPostgresError(error, "40001")) throw error;
        if (attempt === MAX_SERIALIZATION_ATTEMPTS) {
          throw new ConflictException("The publication conflicts with another change. Try again.");
        }
      }
    }
    throw new Error("Publication transaction exhausted without a result.");
  }

  /**
   * A new publication restating the live one (`baseline`) with what `rebuild` re-binds, recorded by the platform
   * (owner Q26): same pack and presentation, a new immutable snapshot and delivery; the baseline is never touched.
   * Recorded only while the baseline is both the live and the latest accepted publication, checked under the server
   * lock, so it never overtakes an operator's newer publication. `rebuild` runs on the recording transaction, after
   * that lock: what it returns other than `rebound` is the outcome and nothing is recorded. It changes gameplay
   * resources, so it is an `all` publication whatever the baseline's scope; the baseline's slices are kept (the pack
   * slice still describes the live pack) and its `all` slice takes the new source hash. Idempotent by `idempotencyKey`.
   */
  async recordRepublication(input: {
    serverId: string;
    baseline: AcquiredDeployment;
    idempotencyKey: string;
    actorUserId: string;
    actorDisplayName: string;
    message: string;
    rebuild: (manager: EntityManager) => Promise<RepublicationRebuild>;
  }): Promise<RepublicationOutcome> {
    const tenantId = this.tenantCtx.requireTenantId();
    const { baseline } = input;
    const build = baseline.resourcePackBuild ?? null;
    const maxArtifactBytes =
      build?.maxArtifactBytes === null || build?.maxArtifactBytes === undefined ? null : Number(build.maxArtifactBytes);
    const buildIdentity = build ? await resourcePackBuildIdentity(build.buildInput, { maxArtifactBytes }) : null;
    for (let attempt = 1; attempt <= MAX_SERIALIZATION_ATTEMPTS; attempt++) {
      try {
        return await this.dataSource.transaction("SERIALIZABLE", async (manager): Promise<RepublicationOutcome> => {
          await this.lockServer(manager, tenantId, input.serverId);
          if (
            await manager.exists(AcquiredDeployment, {
              where: { tenantId, serverId: input.serverId, idempotencyKey: input.idempotencyKey },
            })
          )
            return { status: "skipped", reason: "already-recorded" };
          const latest = await manager.findOne(AcquiredDeployment, {
            where: { tenantId, serverId: input.serverId },
            select: { id: true },
            order: { createdAt: "DESC" },
          });
          if (
            latest?.id !== baseline.id ||
            (await this.liveAcquisition(manager, tenantId, input.serverId))?.id !== baseline.id
          )
            return { status: "skipped", reason: "newer-accepted" };
          const rebuilt = await input.rebuild(manager);
          if (rebuilt.status !== "rebound") return rebuilt;
          if (rebuilt.manifest.contentHash === baseline.runtimeSnapshot.contentHash) return { status: "current" };
          const { manifest, sourceHash } = rebuilt;
          const canonical = canonicalRuntimeSnapshotJson(manifest);
          const slices = baseline.publicationState?.slices ?? {};
          const recorded = await this.acquire(
            manager,
            tenantId,
            {
              serverId: input.serverId,
              idempotencyKey: input.idempotencyKey,
              review: {
                sourceHash,
                activeContentHash: baseline.runtimeSnapshot.contentHash,
                activeDeploymentId: baseline.id,
                candidateContentHash: manifest.contentHash,
              },
              compilerVersion: baseline.compilerVersion,
              manifest,
              canonicalJson: canonical,
              sizeBytes: String(new TextEncoder().encode(canonical).byteLength),
              actorKind: "system",
              actorUserId: input.actorUserId,
              actorDisplayName: input.actorDisplayName,
              message: input.message,
              reviewCounts: { added: 0, modified: 0, removed: 0 },
              flowBookReview: baseline.flowBookReview,
              exactTarget: baseline.exactTarget,
              presentationInputHash: baseline.presentationInputHash,
              resourcePackBuildInput: build?.buildInput ?? null,
              resourcePackMaxArtifactBytes: maxArtifactBytes,
              publicationScope: "all",
              publicationState: slices.all
                ? { ...baseline.publicationState, slices: { ...slices, all: { ...slices.all, sourceHash } } }
                : baseline.publicationState,
            },
            buildIdentity,
          );
          return { status: "recorded", recorded };
        });
      } catch (error) {
        if (!isPostgresError(error, "40001")) throw error;
        if (attempt === MAX_SERIALIZATION_ATTEMPTS) throw error;
      }
    }
    throw new Error("Republication transaction exhausted without a result.");
  }

  /** The acceptance itself, shared by a reviewed publication and a republication: snapshot, pack, supersede, ledger row, delivery. */
  private async acquire(
    manager: EntityManager,
    tenantId: string,
    input: Parameters<RuntimePublicationRepository["createAcquiredDeployment"]>[2] & {
      manifest: RuntimeSnapshotManifest;
      canonicalJson: string;
      sizeBytes: string;
      resourcePackBuildInput: ResourcePackBuildInput | null;
      resourcePackMaxArtifactBytes: number | null;
    },
    buildIdentity: string | null,
  ): Promise<RecordedRuntimePublication> {
    const runtimeSnapshot = await this.findOrCreateSnapshot(manager, input);
    const resourcePackResolution =
      input.resourcePackBuildInput && buildIdentity
        ? await this.findOrCreateResourcePackBuild(
            manager,
            tenantId,
            input.serverId,
            buildIdentity,
            input.resourcePackBuildInput,
            input.resourcePackMaxArtifactBytes,
          )
        : null;
    const resourcePackBuild = resourcePackResolution?.build ?? null;
    await manager.update(
      DeploymentDelivery,
      {
        tenantId,
        serverId: input.serverId,
        status: In([
          DEPLOYMENT_DELIVERY_STATUS.PENDING,
          DEPLOYMENT_DELIVERY_STATUS.DELIVERING,
          DEPLOYMENT_DELIVERY_STATUS.DELIVERED,
          DEPLOYMENT_DELIVERY_STATUS.STAGED,
        ]),
      },
      { status: DEPLOYMENT_DELIVERY_STATUS.SUPERSEDED },
    );
    const acquiredDeployment = await this.createAcquiredDeployment(
      manager,
      tenantId,
      input,
      runtimeSnapshot,
      resourcePackBuild?.id ?? null,
      resourcePackBuild?.artifactId ?? null,
    );
    const delivery = await manager.save(
      DeploymentDelivery,
      manager.create(DeploymentDelivery, {
        tenantId,
        serverId: input.serverId,
        acquiredDeploymentId: acquiredDeployment.id,
        attemptCount: 0,
        ...this.deliveryStateFor(resourcePackBuild),
      }),
    );
    return {
      runtimeSnapshot,
      acquiredDeployment,
      delivery,
      idempotent: false,
      resourcePackBuild,
      resourcePackBuildResult: resourcePackResolution?.result ?? null,
    };
  }

  /**
   * The live publication: the acquisition of the most recently applied delivery, with what a publication compares
   * against it. The one SQL reading of "live" inside a recording transaction (`AcquiredDeploymentRepository.findActiveByServer`
   * is the same ordering outside one).
   */
  private async liveAcquisition(manager: EntityManager, tenantId: string, serverId: string) {
    const rows = await manager.query<
      Array<{
        id: string;
        content_hash: string;
        presentation_input_hash: string;
        catalog?: Exclude<PublicationState["catalog"], undefined>;
        bedrock: boolean;
        compiler_version: string | null;
        missing_bedrock_pack: boolean;
      }>
    >(
      `
        SELECT acquisition."id", snapshot."content_hash", acquisition."presentation_input_hash",
               acquisition."publication_state"->'catalog' AS catalog,
               COALESCE((build."build_input"->>'bedrock')::boolean, false) AS "bedrock",
               build."compiler_version",
               -- missingBedrockPack(build)
               COALESCE(build."status" = 'succeeded' AND (build."build_input"->>'bedrock')::boolean
                 AND build."bedrock_artifact_id" IS NULL, false) AS "missing_bedrock_pack"
        FROM "acquired_deployments" acquisition
        LEFT JOIN "resource_pack_builds" build
          ON build."tenant_id" = acquisition."tenant_id"
         AND build."id" = acquisition."resource_pack_build_id"
        INNER JOIN "deployment_deliveries" delivery
          ON delivery."tenant_id" = acquisition."tenant_id"
         AND delivery."acquired_deployment_id" = acquisition."id"
         AND delivery."status" = 'applied'
        INNER JOIN "runtime_snapshots" snapshot
          ON snapshot."id" = acquisition."runtime_snapshot_id"
        WHERE acquisition."tenant_id" = $1
          AND acquisition."server_id" = $2
        ORDER BY delivery."updated_at" DESC, acquisition."created_at" DESC
        LIMIT 1
      `,
      [tenantId, serverId],
    );
    return rows[0] ?? null;
  }

  private async lockServer(manager: EntityManager, tenantId: string, serverId: string): Promise<void> {
    const server = await manager.findOne(Server, {
      where: { tenantId, id: serverId },
      lock: { mode: "pessimistic_write" },
    });
    if (!server) throw new NotFoundException("Server not found");
  }

  /**
   * Freeze the complete mutable Composition while the reviewed Source Hash is rechecked. Legacy
   * component/placement endpoints do not take the Server lock, so relying on that row alone would
   * leave a narrow race for API clients outside the new Save Unit endpoint.
   */
  private async lockAuthoringRows(manager: EntityManager, tenantId: string, serverId: string): Promise<void> {
    const compositions = await manager.query<Array<{ id: string }>>(
      `
        SELECT "id"
        FROM "server_compositions"
        WHERE "tenant_id" = $1 AND "server_id" = $2
        FOR UPDATE
      `,
      [tenantId, serverId],
    );
    const compositionId = compositions[0]?.id;
    if (!compositionId) throw new NotFoundException("Server Composition not found");
    await manager.query(
      `SELECT "id" FROM "composition_components" WHERE "tenant_id" = $1 AND "composition_id" = $2 FOR UPDATE`,
      [tenantId, compositionId],
    );
    await manager.query(`SELECT "id" FROM "placements" WHERE "tenant_id" = $1 AND "composition_id" = $2 FOR UPDATE`, [
      tenantId,
      compositionId,
    ]);
    await manager.query(
      `SELECT "id" FROM "composition_item_refs" WHERE "tenant_id" = $1 AND "composition_id" = $2 FOR UPDATE`,
      [tenantId, compositionId],
    );
    await manager.query(
      `SELECT "id" FROM "composition_scenario_refs" WHERE "tenant_id" = $1 AND "composition_id" = $2 FOR UPDATE`,
      [tenantId, compositionId],
    );
    await manager.query(
      `
        SELECT "id" FROM "scenario_versions"
        WHERE "id" IN (
          SELECT "scenario_version_id" FROM "composition_scenario_refs"
          WHERE "tenant_id" = $1 AND "composition_id" = $2
        )
        FOR SHARE
      `,
      [tenantId, compositionId],
    );
    await manager.query(`SELECT "id" FROM "content_definitions" WHERE "tenant_id" = $1 ORDER BY "id" FOR SHARE`, [
      tenantId,
    ]);
    await manager.query(`SELECT "key" FROM "preset_skins" FOR SHARE`);
  }

  /**
   * The preview CAS is checked once more under the server row lock that serialises acceptance.
   * This closes the race where a delivery becomes active after preview but before this transaction.
   */
  private async assertActiveBaseline(
    manager: EntityManager,
    tenantId: string,
    input: {
      serverId: string;
      review: PublicationReviewToken;
      manifest: RuntimeSnapshotManifest;
      presentationInputHash: string;
      resourcePackBuildInput: ResourcePackBuildInput | null;
      publicationState?: PublicationState;
    },
  ): Promise<void> {
    const live = await this.liveAcquisition(manager, tenantId, input.serverId);
    const activeContentHash = live?.content_hash ?? null;
    const activeDeploymentId = live?.id ?? null;
    const activePresentationInputHash = live?.presentation_input_hash ?? null;
    if (
      activeContentHash !== input.review.activeContentHash ||
      activeDeploymentId !== input.review.activeDeploymentId
    ) {
      throw new ConflictException(
        "The live in-game version changed after the review. Refresh Publish before trying again.",
      );
    }
    if (
      activeContentHash === input.manifest.contentHash &&
      !catalogChanged(live?.catalog, input.publicationState?.catalog) &&
      activePresentationInputHash === input.presentationInputHash &&
      (live?.bedrock ?? false) === (input.resourcePackBuildInput?.bedrock === true) &&
      (live?.compiler_version ?? null) === (input.resourcePackBuildInput?.compilerVersion ?? null) &&
      !(live?.missing_bedrock_pack ?? false)
    ) {
      throw new ConflictException("There are no new saved changes to publish.");
    }
  }

  /**
   * Scoped compilation happens before the transaction so it can reuse the accepted build. The
   * server lock makes this final read the serialization point: a concurrent full/scoped winner
   * is observed here instead of being silently overwritten by a stale successor.
   */
  private async assertLatestAcceptedBaseline(
    manager: EntityManager,
    tenantId: string,
    serverId: string,
    expectedId: string | null,
  ): Promise<void> {
    const latest = await manager.findOne(AcquiredDeployment, {
      where: { tenantId, serverId },
      select: { id: true },
      order: { createdAt: "DESC" },
    });
    if ((latest?.id ?? null) !== expectedId) {
      throw new ConflictException(
        "The accepted publication changed while publishing. Refresh the review and try again.",
      );
    }
  }

  private async createAcquiredDeployment(
    manager: EntityManager,
    tenantId: string,
    input: {
      serverId: string;
      idempotencyKey: string;
      review: PublicationReviewToken;
      compilerVersion: string;
      actorKind?: PublicationActorKind;
      actorUserId: string;
      actorDisplayName: string;
      message: string | null;
      reviewCounts: PublicationChangeCounts;
      flowBookReview?: CapturedFlowBook | null;
      exactTarget: AcquiredDeployment["exactTarget"];
      presentationInputHash: string;
      publicationScope?: PublicationScope;
      publicationState?: PublicationState;
    },
    runtimeSnapshot: RuntimeSnapshot,
    resourcePackBuildId: string | null,
    resourcePackArtifactId: string | null,
  ): Promise<AcquiredDeployment> {
    try {
      return await manager.save(
        AcquiredDeployment,
        manager.create(AcquiredDeployment, {
          tenantId,
          serverId: input.serverId,
          runtimeSnapshotId: runtimeSnapshot.id,
          idempotencyKey: input.idempotencyKey,
          sourceHash: input.review.sourceHash,
          compilerVersion: input.compilerVersion,
          actorKind: input.actorKind ?? "human",
          actorUserId: input.actorUserId,
          actorDisplayName: input.actorDisplayName,
          publicationMessage: input.message,
          reviewCounts: input.reviewCounts,
          flowBookReview: input.flowBookReview ?? null,
          activeBaselineContentHash: input.review.activeContentHash,
          activeBaselineDeploymentId: input.review.activeDeploymentId,
          resourcePackBuildId,
          resourcePackArtifactId,
          exactTarget: input.exactTarget,
          presentationInputHash: input.presentationInputHash,
          publicationScope: input.publicationScope ?? "all",
          publicationState: input.publicationState ?? { version: 1, slices: {} },
        }),
      );
    } catch (error) {
      if (!isPostgresError(error, "23505")) throw error;
      const raced = await manager.findOne(AcquiredDeployment, {
        where: {
          tenantId,
          serverId: input.serverId,
          idempotencyKey: input.idempotencyKey,
        },
        relations: { runtimeSnapshot: true },
      });
      if (
        raced &&
        raced.sourceHash === input.review.sourceHash &&
        raced.runtimeSnapshot.contentHash === runtimeSnapshot.contentHash &&
        raced.activeBaselineContentHash === input.review.activeContentHash &&
        raced.activeBaselineDeploymentId === input.review.activeDeploymentId &&
        raced.exactTarget === input.exactTarget &&
        raced.presentationInputHash === input.presentationInputHash &&
        raced.publicationScope === (input.publicationScope ?? "all") &&
        canonicalJson(raced.publicationState) === canonicalJson(input.publicationState ?? { version: 1, slices: {} })
      ) {
        return raced;
      }
      throw new ConflictException("This publication key was already used for different content.");
    }
  }

  private async findOrCreateResourcePackBuild(
    manager: EntityManager,
    tenantId: string,
    serverId: string,
    buildIdentity: string,
    buildInput: ResourcePackBuildInput,
    maxArtifactBytes: number | null,
  ): Promise<{
    build: ResourcePackBuild;
    result: "created" | "build_reuse" | "artifact_reuse";
  }> {
    const existing = await manager.findOneBy(ResourcePackBuild, {
      tenantId,
      serverId,
      buildIdentity,
    });
    if (existing) {
      await this.supersedePendingBuilds(manager, tenantId, serverId, existing.id);
      await manager.update(
        ResourcePackBuild,
        { id: existing.id, tenantId },
        {
          requestedAt: () => "now()",
          ...(existing.status === "superseded"
            ? { status: "pending" as const, completedAt: null }
            : existing.status === "failed" && existing.failureCode !== PLAN_SIZE_FAILURE
              ? // A new publication of the same pack builds it again with fresh attempts: only a
                // plan-size failure is a verdict on the bytes themselves.
                {
                  status: "pending" as const,
                  attemptCount: 0,
                  failureCode: null,
                  diagnostics: [],
                  startedAt: null,
                  completedAt: null,
                }
              : missingBedrockPack(existing)
                ? // Its Java pack sealed without the Bedrock Pack (ADR-0152 §5): a new publication tries again.
                  {
                    status: "pending" as const,
                    attemptCount: 0,
                    artifactId: null,
                    bedrockOutcome: null,
                    startedAt: null,
                    completedAt: null,
                  }
                : {}),
        },
      );
      const build = await manager.findOneByOrFail(ResourcePackBuild, {
        id: existing.id,
        tenantId,
      });
      return {
        build,
        result: build.artifactId ? "artifact_reuse" : "build_reuse",
      };
    }
    await this.supersedePendingBuilds(manager, tenantId, serverId, null);
    return {
      build: await manager.save(
        ResourcePackBuild,
        manager.create(ResourcePackBuild, {
          tenantId,
          serverId,
          buildIdentity,
          presentationInputHash: buildInput.presentationInputHash,
          exactTarget: buildInput.exactTarget,
          compilerVersion: buildInput.compilerVersion,
          status: "pending",
          attemptCount: 0,
          maxAttempts: 3,
          failureCode: null,
          diagnostics: [],
          buildInput,
          maxArtifactBytes: maxArtifactBytes === null ? null : String(maxArtifactBytes),
          artifactId: null,
          startedAt: null,
          completedAt: null,
          requestedAt: new Date(),
        }),
      ),
      result: "created",
    };
  }

  /**
   * A delivery waits on its pack, unless the pack failed for good (Sprint 148): then it is
   * recorded failed, with the build's reason, and never requested.
   */
  private deliveryStateFor(
    build: ResourcePackBuild | null | undefined,
  ): Pick<DeploymentDelivery, "status" | "lastError"> {
    return build && buildFailedForGood(build)
      ? {
          status: DEPLOYMENT_DELIVERY_STATUS.FAILED,
          lastError: { code: build.failureCode, message: buildFailureMessage(build) },
        }
      : { status: DEPLOYMENT_DELIVERY_STATUS.PENDING, lastError: null };
  }

  private async supersedePendingBuilds(
    manager: EntityManager,
    tenantId: string,
    serverId: string,
    exceptBuildId: string | null,
  ): Promise<void> {
    const query = manager
      .createQueryBuilder()
      .update(ResourcePackBuild)
      .set({ status: "superseded", completedAt: () => "now()" })
      .where("tenant_id = :tenantId AND server_id = :serverId AND status = 'pending'", { tenantId, serverId });
    if (exceptBuildId) query.andWhere("id <> :exceptBuildId", { exceptBuildId });
    await query.execute();
  }

  private async findOrCreateSnapshot(
    manager: EntityManager,
    input: {
      manifest: RuntimeSnapshotManifest;
      canonicalJson: string;
      sizeBytes: string;
    },
  ): Promise<RuntimeSnapshot> {
    const existing = await manager.findOneBy(RuntimeSnapshot, {
      contentHash: input.manifest.contentHash,
    });
    if (existing) return existing;

    await manager.query(
      `
        INSERT INTO "runtime_snapshots"
          ("content_hash", "format_version", "canonical_json", "manifest", "size_bytes")
        VALUES ($1, $2, $3, $4::jsonb, $5)
        ON CONFLICT ("content_hash") DO NOTHING
      `,
      [
        input.manifest.contentHash,
        input.manifest.formatVersion,
        input.canonicalJson,
        JSON.stringify(input.manifest),
        input.sizeBytes,
      ],
    );

    const snapshot = await manager.findOneBy(RuntimeSnapshot, {
      contentHash: input.manifest.contentHash,
    });
    if (!snapshot) throw new Error("Runtime Snapshot not saved.");
    return snapshot;
  }
}

function isPostgresError(error: unknown, code: string): boolean {
  return error instanceof QueryFailedError && (error.driverError as { code?: string }).code === code;
}

/** A Bedrock build whose Java pack sealed without its Bedrock Pack: the next publication builds it again. */
export function missingBedrockPack(build: ResourcePackBuild): boolean {
  return build.status === "succeeded" && build.buildInput.bedrock === true && build.bedrockArtifactId === null;
}
