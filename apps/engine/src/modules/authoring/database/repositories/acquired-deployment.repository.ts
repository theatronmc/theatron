import { Injectable } from "@nestjs/common";
import { DataSource, QueryFailedError } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { AcquiredDeployment } from "engine/modules/authoring/database/entities/acquired-deployment.entity.ts";
import type { DeploymentDeliveryStatus } from "engine/modules/authoring/database/entities/deployment-delivery.entity.ts";
import {
  GENERIC_BUILD_FAILURE_MESSAGE,
  PLAN_SIZE_FAILURE,
} from "engine/modules/authoring/domain/resource-pack-build-failure.ts";
import type { BuildDeliveryOutcomes } from "engine/modules/authoring/ports/resource-pack-build-ledger.ts";
import type { AcquiredDeployments } from "engine/modules/authoring/ports/deployment-records.ts";

@Injectable()
export class AcquiredDeploymentRepository
  extends TenantScopedRepository<AcquiredDeployment>
  implements BuildDeliveryOutcomes, AcquiredDeployments
{
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(AcquiredDeployment), tenantCtx);
  }

  findById(id: string): Promise<AcquiredDeployment | null> {
    return this.findOne({
      where: { id },
      relations: {
        runtimeSnapshot: true,
        deliveries: true,
        resourcePackBuild: { bedrockArtifact: true },
        resourcePackArtifact: true,
      },
    });
  }

  findByServerIdempotencyKey(serverId: string, idempotencyKey: string): Promise<AcquiredDeployment | null> {
    return this.findOne({
      where: { serverId, idempotencyKey },
      relations: { runtimeSnapshot: true, deliveries: true, resourcePackBuild: true },
    });
  }

  findLatestByServer(serverId: string): Promise<AcquiredDeployment | null> {
    return this.findOne({
      where: { serverId },
      relations: { runtimeSnapshot: true, deliveries: true, resourcePackBuild: true },
      order: { createdAt: "DESC", deliveries: { requestedAt: "DESC" } },
    });
  }

  findActiveByServer(serverId: string): Promise<AcquiredDeployment | null> {
    return this.findLatestByDeliveryStatuses(serverId, ["applied"]);
  }

  findHistoryByServer(serverId: string, limit = 20, offset = 0): Promise<AcquiredDeployment[]> {
    return this.find({
      where: { serverId },
      relations: { runtimeSnapshot: true, deliveries: true, resourcePackBuild: true },
      order: { createdAt: "DESC", deliveries: { requestedAt: "DESC" } },
      take: limit,
      skip: offset,
    });
  }

  /** Latest acquisition having a delivery in one of the requested lifecycle states. */
  findLatestByDeliveryStatuses(
    serverId: string,
    statuses: DeploymentDeliveryStatus[],
    excludingAcquisitionId?: string,
  ): Promise<AcquiredDeployment | null> {
    const query = this.scopedQueryBuilder("acquisition")
      .innerJoinAndSelect("acquisition.runtimeSnapshot", "runtimeSnapshot")
      .leftJoinAndSelect("acquisition.resourcePackBuild", "resourcePackBuild")
      .innerJoinAndSelect("acquisition.deliveries", "delivery", "delivery.status IN (:...statuses)", { statuses })
      .andWhere("acquisition.serverId = :serverId", { serverId })
      .orderBy("delivery.updatedAt", "DESC")
      .addOrderBy("acquisition.createdAt", "DESC");
    if (excludingAcquisitionId) {
      query.andWhere("acquisition.id != :excludingAcquisitionId", {
        excludingAcquisitionId,
      });
    }
    return query.getOne();
  }

  async createForServer(input: {
    serverId: string;
    runtimeSnapshotId: string;
    idempotencyKey: string;
    sourceHash: string;
    compilerVersion: string;
    exactTarget: AcquiredDeployment["exactTarget"];
    presentationInputHash: string;
  }): Promise<AcquiredDeployment> {
    try {
      return await this.save(input);
    } catch (error) {
      if (isPostgresError(error, "23505")) {
        const existing = await this.findByServerIdempotencyKey(input.serverId, input.idempotencyKey);
        if (existing) return existing;
      }
      throw error;
    }
  }

  async linkArtifactForBuild(buildId: string, artifactId: string): Promise<number> {
    return this.scopedQueryBuilder("acquisition")
      .update(AcquiredDeployment)
      .set({ resourcePackArtifactId: artifactId })
      .where("resource_pack_build_id = :buildId", { buildId })
      .andWhere("resource_pack_artifact_id IS NULL")
      .execute()
      .then((result) => result.affected ?? 0);
  }

  /**
   * A build that failed for good fails the deliveries still waiting on its pack (Sprint 148),
   * which would otherwise stay pending forever, with the build's reason as their last error.
   */
  async failDeliveriesWaitingOnBuild(buildId: string, lastError: { code: string; message: string }): Promise<number> {
    const tenantId = this.tenantCtx.requireTenantId();
    const rows = await this.unscoped().query<unknown[]>(
      `UPDATE "deployment_deliveries" AS delivery
          SET "status" = 'failed', "last_error" = $3::jsonb, "updated_at" = now()
         FROM "acquired_deployments" AS acquisition
        WHERE delivery."tenant_id" = $1
          AND acquisition."tenant_id" = $1
          AND acquisition."id" = delivery."acquired_deployment_id"
          AND acquisition."resource_pack_build_id" = $2
          AND acquisition."resource_pack_artifact_id" IS NULL
          AND delivery."status" = 'pending'
        RETURNING delivery."id"`,
      [tenantId, buildId, JSON.stringify(lastError)],
    );
    return rows.length;
  }

  /**
   * The reconciler's sweep (Sprint 148): deliveries still pending on a build that failed for good
   * — a plan-size failure, or every attempt spent, the lease-expiry path included — fail with the
   * build's reason. Repairs a worker that died between failing the build and its deliveries, and
   * builds that failed before this rule existed.
   */
  async failDeliveriesOfFailedBuildsAcrossTenants(): Promise<number> {
    if (!this.tenantCtx.isPlatform() || this.tenantCtx.getTenantIdOrPlatform() !== null) {
      throw new Error("The failed-build delivery sweep requires a system tenant frame");
    }
    const rows = await this.unscoped().query<unknown[]>(
      `UPDATE "deployment_deliveries" AS delivery
          SET "status" = 'failed', "updated_at" = now(),
              "last_error" = jsonb_build_object(
                'code', build."failure_code",
                'message', CASE
                  WHEN build."failure_code" = $1 AND build."diagnostics"->0->>'message' IS NOT NULL
                    THEN build."diagnostics"->0->>'message'
                  ELSE $2
                END)
         FROM "acquired_deployments" AS acquisition
         JOIN "resource_pack_builds" AS build
           ON build."tenant_id" = acquisition."tenant_id" AND build."id" = acquisition."resource_pack_build_id"
        WHERE delivery."tenant_id" = acquisition."tenant_id"
          AND delivery."acquired_deployment_id" = acquisition."id"
          AND acquisition."resource_pack_artifact_id" IS NULL
          AND delivery."status" = 'pending'
          AND build."status" = 'failed'
          AND (build."failure_code" = $1 OR build."attempt_count" >= build."max_attempts")
        RETURNING delivery."id"`,
      [PLAN_SIZE_FAILURE, GENERIC_BUILD_FAILURE_MESSAGE],
    );
    return rows.length;
  }

  async repairSucceededArtifactLinksAcrossTenants(): Promise<number> {
    if (!this.tenantCtx.isPlatform() || this.tenantCtx.getTenantIdOrPlatform() !== null) {
      throw new Error("Resource-pack artifact link repair requires a system tenant frame");
    }
    const rows = await this.unscoped().query<unknown[]>(`
      UPDATE "acquired_deployments" AS acquisition
      SET "resource_pack_artifact_id" = build."artifact_id"
      FROM "resource_pack_builds" AS build
      WHERE acquisition."tenant_id" = build."tenant_id"
        AND acquisition."resource_pack_build_id" = build."id"
        AND acquisition."resource_pack_artifact_id" IS NULL
        AND build."status" = 'succeeded'
        AND build."artifact_id" IS NOT NULL
      RETURNING acquisition."id"
    `);
    return rows.length;
  }
}

function isPostgresError(error: unknown, code: string): boolean {
  return error instanceof QueryFailedError && (error.driverError as { code?: string }).code === code;
}
