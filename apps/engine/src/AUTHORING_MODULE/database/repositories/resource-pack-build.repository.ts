import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import { AcquiredDeployment } from "../entities/acquired-deployment.entity.ts";
import type {
  PublicationState,
  ResourcePackDiagnostic,
  ResourcePackExactTarget,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { ResourcePackBuild } from "../entities/resource-pack-build.entity.ts";
import { PLAN_SIZE_FAILURE } from "../../domain/resource-pack-build-failure.ts";

export const RECONCILIATION_LOCK = "theatron.resource-pack-reconciliation";

@Injectable()
export class ResourcePackBuildRepository extends TenantScopedRepository<ResourcePackBuild> {
  constructor(
    private readonly dataSource: DataSource,
    tenantContext: TenantContextService,
  ) {
    super(dataSource.getRepository(ResourcePackBuild), tenantContext);
  }

  /**
   * Runs `work` only if no other process is reconciling: every worker replica runs the reconciler,
   * and N of them re-enqueueing the same pending builds each minute multiplies Redis load for
   * nothing. A session-level advisory lock on one pinned connection, so a crashed holder releases
   * it with its connection. Returns null when another process holds it.
   */
  async withReconciliationLock<T>(work: () => Promise<T>): Promise<T | null> {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      const [{ acquired }] = (await runner.query(
        "SELECT pg_try_advisory_lock(hashtext($1)) AS acquired",
        [RECONCILIATION_LOCK],
      )) as Array<{ acquired: boolean }>;
      if (!acquired) return null;
      try {
        return await work();
      } finally {
        await runner.query("SELECT pg_advisory_unlock(hashtext($1))", [
          RECONCILIATION_LOCK,
        ]);
      }
    } finally {
      await runner.release();
    }
  }

  findById(id: string) {
    return this.findOne({ where: { id }, relations: { artifact: true } });
  }

  findByIdentity(serverId: string, buildIdentity: string) {
    return this.findOne({
      where: { serverId, buildIdentity },
      relations: { artifact: true },
    });
  }

  listForServer(serverId: string) {
    return this.find({
      where: { serverId },
      relations: { artifact: true },
      order: { requestedAt: "DESC" },
      take: 50,
    });
  }

  async claim(
    id: string,
    expectedAttempt: number,
    staleAfterSeconds: number,
  ): Promise<ResourcePackBuild | null> {
    const tenantId = this.tenantCtx.requireTenantId();
    const result = await this.unscoped()
      .createQueryBuilder()
      .update(ResourcePackBuild)
      .set({
        status: "running",
        attemptCount: () => '"attempt_count" + 1',
        startedAt: () => "now()",
        diagnostics: [],
      })
      .where("id = :id AND tenant_id = :tenantId", { id, tenantId })
      .andWhere(
        "status = 'pending' AND attempt_count = :expectedAttempt AND attempt_count < max_attempts",
        {
          expectedAttempt,
        },
      )
      .execute();
    if (result.affected === 1) return this.findById(id);
    const recovered = await this.unscoped()
      .createQueryBuilder()
      .update(ResourcePackBuild)
      .set({
        attemptCount: () => '"attempt_count" + 1',
        startedAt: () => "now()",
        diagnostics: [],
      })
      .where("id = :id AND tenant_id = :tenantId", { id, tenantId })
      .andWhere("status = 'running' AND attempt_count < max_attempts")
      .andWhere("started_at < now() - (:seconds * interval '1 second')", {
        seconds: staleAfterSeconds,
      })
      .execute();
    return recovered.affected === 1 ? this.findById(id) : null;
  }

  async succeed(input: {
    id: string;
    attempt: number;
    artifactId: string;
    bedrockArtifactId: string | null;
    bedrockOutcome: ResourcePackBuild["bedrockOutcome"];
  }): Promise<boolean> {
    return (
      (await this.update(
        { id: input.id, status: "running", attemptCount: input.attempt },
        {
          status: "succeeded",
          artifactId: input.artifactId,
          bedrockArtifactId: input.bedrockArtifactId,
          bedrockOutcome: input.bedrockOutcome,
          completedAt: () => "now()",
          failureCode: null,
          diagnostics: [],
        },
      )) === 1
    );
  }

  async fail(input: {
    id: string;
    attempt: number;
    code: string;
    diagnostics: ResourcePackDiagnostic[];
  }): Promise<boolean> {
    return (
      (await this.update(
        { id: input.id, status: "running", attemptCount: input.attempt },
        {
          status: "failed",
          artifactId: null,
          completedAt: () => "now()",
          failureCode: input.code,
          diagnostics: input.diagnostics.slice(0, 256),
        },
      )) === 1
    );
  }

  async requeueTransientFailure(input: {
    id: string;
    attempt: number;
    diagnostics: ResourcePackDiagnostic[];
  }): Promise<boolean> {
    return (
      (await this.update(
        { id: input.id, status: "running", attemptCount: input.attempt },
        {
          status: "pending",
          startedAt: null,
          diagnostics: input.diagnostics.slice(0, 256),
        },
      )) === 1
    );
  }

  /**
   * Hands a build a stopping worker could not finish back to the queue, returning the attempt its
   * claim consumed: the worker was interrupted, the build did not fail. The attempt check makes it
   * a no-op once the build has settled or another worker has taken the lease over.
   */
  async releaseInterrupted(input: {
    id: string;
    attempt: number;
  }): Promise<boolean> {
    return (
      (await this.update(
        { id: input.id, status: "running", attemptCount: input.attempt },
        {
          status: "pending",
          attemptCount: input.attempt - 1,
          startedAt: null,
        },
      )) === 1
    );
  }

  async retry(
    id: string,
    verifyBaseline: (state: PublicationState, manager: EntityManager) => Promise<void>,
  ): Promise<ResourcePackBuild> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      const build = await manager.findOne(ResourcePackBuild, {
        where: { id, tenantId },
        lock: { mode: "pessimistic_write" },
      });
      if (!build) throw new NotFoundException("Resource-pack build not found");
      if (build.status !== "failed")
        throw new ConflictException(
          "Only failed resource-pack builds can be retried",
        );
      if (build.attemptCount >= build.maxAttempts)
        throw new ConflictException("Resource-pack build retry limit reached");
      if (build.failureCode === PLAN_SIZE_FAILURE)
        throw new ConflictException(
          "The resource pack exceeds your plan's limit. Make it smaller or move to a plan with a higher limit, then publish again.",
        );

      const publication = await manager.findOne(AcquiredDeployment, {
        select: { publicationState: true },
        where: { tenantId, serverId: build.serverId, resourcePackBuildId: id },
        order: { createdAt: "DESC", id: "DESC" },
      });
      await verifyBaseline(publication?.publicationState ?? { version: 1, slices: {} }, manager);
      await manager.update(ResourcePackBuild, { tenantId, id }, {
        status: "pending",
        failureCode: null,
        diagnostics: [],
        startedAt: null,
        completedAt: null,
      });
      return manager.findOneOrFail(ResourcePackBuild, {
        where: { tenantId, id },
        relations: { artifact: true },
      });
    });
  }

  listPendingForReconciliation(
    limit = 1_000,
  ): Promise<
    Array<Pick<ResourcePackBuild, "id" | "tenantId" | "attemptCount">>
  > {
    if (
      !this.tenantCtx.isPlatform() ||
      this.tenantCtx.getTenantIdOrPlatform() !== null
    ) {
      throw new Error(
        "Pending resource-pack reconciliation requires a system tenant frame",
      );
    }
    return this.unscoped()
      .createQueryBuilder("build")
      .select(["build.id", "build.tenantId", "build.attemptCount"])
      .where("build.status = 'pending'")
      .andWhere("build.attempt_count < build.max_attempts")
      .orderBy("build.created_at", "ASC")
      .limit(Math.min(Math.max(limit, 1), 1_000))
      .getMany();
  }

  async recoverStaleRunningForReconciliation(
    staleAfterSeconds: number,
  ): Promise<number> {
    if (
      !this.tenantCtx.isPlatform() ||
      this.tenantCtx.getTenantIdOrPlatform() !== null
    ) {
      throw new Error(
        "Stale resource-pack recovery requires a system tenant frame",
      );
    }
    const result = await this.unscoped()
      .createQueryBuilder()
      .update(ResourcePackBuild)
      .set({ status: "pending", startedAt: null })
      .where("status = 'running'")
      .andWhere("started_at < now() - (:seconds * interval '1 second')", {
        seconds: staleAfterSeconds,
      })
      .andWhere("attempt_count < max_attempts")
      .execute();
    return result.affected ?? 0;
  }

  async failExhaustedStaleRunningForReconciliation(
    staleAfterSeconds: number,
  ): Promise<ResourcePackExactTarget[]> {
    if (
      !this.tenantCtx.isPlatform() ||
      this.tenantCtx.getTenantIdOrPlatform() !== null
    ) {
      throw new Error(
        "Exhausted resource-pack recovery requires a system tenant frame",
      );
    }
    const code = "worker.lease-exhausted";
    const result = await this.unscoped()
      .createQueryBuilder()
      .update(ResourcePackBuild)
      .set({
        status: "failed",
        failureCode: code,
        diagnostics: [
          {
            code,
            path: "build",
            message: "resource-pack worker lease expired on the final attempt",
          },
        ],
        completedAt: () => "now()",
      })
      .where("status = 'running'")
      .andWhere("attempt_count >= max_attempts")
      .andWhere("started_at < now() - (:seconds * interval '1 second')", {
        seconds: staleAfterSeconds,
      })
      .returning(["exactTarget"])
      .execute();
    return (result.raw as Array<{ exact_target: ResourcePackExactTarget }>).map(
      (row) => row.exact_target,
    );
  }
}
