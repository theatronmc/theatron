import type { DeploymentActivity } from "../../ports/deployment-activity.ts";
import { Injectable } from "@nestjs/common";
import type { SealedDeploymentEnvelope } from "@apeyron-engineering/shared-types";
import { DataSource, In, IsNull } from "typeorm";
import { ServerInstallation } from "../entities/server-installation.entity.ts";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { DeploymentDelivery } from "../../../AUTHORING_MODULE/database/entities/deployment-delivery.entity.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import {
  SEALED_DEPLOYMENT_DELIVERY_STATUS,
  SealedDeploymentDelivery,
} from "../entities/sealed-deployment-delivery.entity.ts";

/** The runtime kinds an NPC compiles to (the same set `publication-review.ts` treats as an NPC). */
const NPC_RUNTIME_KINDS = ["npc", "theatron:npc", "marketplace-npc"];

const ACTIONABLE_STATUSES = [
  SEALED_DEPLOYMENT_DELIVERY_STATUS.WAITING_FOR_INSTALLATION,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.PENDING_SEAL,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.READY,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.DELIVERING,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.STAGED,
] as const;

const ACKABLE_STATUSES = [
  SEALED_DEPLOYMENT_DELIVERY_STATUS.READY,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.DELIVERING,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.STAGED,
] as const;

const RECONNECTABLE_STATUSES = [
  SEALED_DEPLOYMENT_DELIVERY_STATUS.READY,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.DELIVERING,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.STAGED,
] as const;

@Injectable()
export class SealedDeploymentDeliveryRepository extends TenantScopedRepository<SealedDeploymentDelivery> implements DeploymentActivity {
  constructor(
    private readonly dataSource: DataSource,
    tenantCtx: TenantContextService,
  ) {
    super(dataSource.getRepository(SealedDeploymentDelivery), tenantCtx);
  }

  /** A replacement installation gets its own attempt without rewriting applied history. */
  forInstallationRebind(
    serverId: string,
    installationId: string,
  ): Promise<DeploymentDelivery | null> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      const server = await manager.findOne(Server, {
        where: { id: serverId, tenantId },
        lock: { mode: "pessimistic_write" },
      });
      if (!server) return null;
      const installation = await manager.findOne(ServerInstallation, {
        where: {
          id: installationId,
          tenantId,
          serverId,
          status: "active",
        },
      });
      if (!installation) return null;
      const latest = await manager.findOne(DeploymentDelivery, {
        where: { serverId, tenantId },
        order: { requestedAt: "DESC", id: "DESC" },
        relations: { acquiredDeployment: { runtimeSnapshot: true } },
      });
      if (
        !latest ||
        latest.status === "failed" ||
        latest.status === "superseded"
      )
        return null;
      if (latest.status !== "applied") return latest;
      const alreadyApplied = await manager.findOne(SealedDeploymentDelivery, {
        where: {
          tenantId,
          serverId,
          installationId,
          deploymentDeliveryId: latest.id,
          sealStatus: "applied",
        },
      });
      if (alreadyApplied) return latest;
      const attempt = await manager.save(
        DeploymentDelivery,
        manager.create(DeploymentDelivery, {
          tenantId,
          serverId,
          acquiredDeploymentId: latest.acquiredDeploymentId,
          status: "pending",
          attemptCount: 0,
        }),
      );
      attempt.acquiredDeployment = latest.acquiredDeployment;
      return attempt;
    });
  }

  async recordRequested(input: {
    serverId: string;
    deploymentDeliveryId: string;
    acquiredDeploymentId: string;
    runtimeSnapshotContentHash: string;
    installationId: string | null;
  }): Promise<SealedDeploymentDelivery> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      const server = await manager.findOne(Server, {
        where: { id: input.serverId, tenantId },
        lock: { mode: "pessimistic_write" },
      });
      if (!server) throw new Error("Delivery server not found");
      const existing = await manager.findOne(SealedDeploymentDelivery, {
        where: {
          tenantId,
          deploymentDeliveryId: input.deploymentDeliveryId,
          installationId: input.installationId ?? IsNull(),
        },
      });
      if (existing) return existing;
      const delivery = await manager.findOne(DeploymentDelivery, {
        where: {
          id: input.deploymentDeliveryId,
          tenantId,
          serverId: input.serverId,
          acquiredDeploymentId: input.acquiredDeploymentId,
        },
      });
      if (!delivery) throw new Error("Publication delivery not found");
      const latest = await manager.findOne(DeploymentDelivery, {
        where: { tenantId, serverId: input.serverId },
        order: { requestedAt: "DESC", id: "DESC" },
      });
      const activeInstallation = await manager.findOne(ServerInstallation, {
        where: { tenantId, serverId: input.serverId, status: "active" },
      });
      const superseded =
        (activeInstallation?.id ?? null) !== input.installationId ||
        latest?.id !== delivery.id ||
        !["pending", "delivering", "delivered", "staged"].includes(
          delivery.status,
        );
      const saved = await manager.save(
        SealedDeploymentDelivery,
        manager.create(SealedDeploymentDelivery, {
          ...input,
          tenantId,
          requestedAt: delivery.requestedAt,
          sealStatus: superseded
            ? "superseded"
            : input.installationId
              ? "pending_seal"
              : "waiting_for_installation",
          sealError: input.installationId
            ? null
            : {
                code: "installation-missing",
                message: "No active installation for this server.",
              },
          sealedEnvelope: null,
          sealedAt: null,
        }),
      );
      if (!superseded)
        await manager
          .createQueryBuilder()
          .update(SealedDeploymentDelivery)
          .set({ sealStatus: "superseded" })
          .where(
            "tenant_id = :tenantId AND server_id = :serverId AND id <> :id",
            {
              tenantId,
              serverId: input.serverId,
              id: saved.id,
            },
          )
          .andWhere("seal_status IN (:...statuses)", {
            statuses: [...ACTIONABLE_STATUSES],
          })
          .execute();
      return saved;
    });
  }

  async markReady(
    id: string,
    envelope: SealedDeploymentEnvelope,
  ): Promise<SealedDeploymentDelivery> {
    await this.update(
      {
        id,
        sealStatus: SEALED_DEPLOYMENT_DELIVERY_STATUS.PENDING_SEAL,
      },
      {
        sealStatus: SEALED_DEPLOYMENT_DELIVERY_STATUS.READY,
        sealError: null,
        sealedEnvelope: envelope,
        sealedAt: new Date(),
      },
    );
    return this.requireById(id);
  }

  async markFailed(
    id: string,
    sealError: Record<string, unknown>,
  ): Promise<SealedDeploymentDelivery> {
    await this.update(
      {
        id,
        sealStatus: SEALED_DEPLOYMENT_DELIVERY_STATUS.PENDING_SEAL,
      },
      {
        sealStatus: SEALED_DEPLOYMENT_DELIVERY_STATUS.FAILED,
        sealError: sealError as never,
        sealedEnvelope: null,
        sealedAt: null,
      },
    );
    return this.requireById(id);
  }

  findForInstallation(input: {
    deploymentDeliveryId: string;
    serverId: string;
    installationId: string;
  }): Promise<SealedDeploymentDelivery | null> {
    return this.findOne({
      where: input,
      relations: { deploymentDelivery: true },
    });
  }

  latestReconnectableForInstallation(input: {
    serverId: string;
    installationId: string;
  }): Promise<SealedDeploymentDelivery | null> {
    return this.findOne({
      where: {
        serverId: input.serverId,
        installationId: input.installationId,
        sealStatus: In([...RECONNECTABLE_STATUSES]),
        deploymentDelivery: {
          status: In(["pending", "delivering", "staged", "delivered"]),
        },
      },
      order: { requestedAt: "DESC" },
    });
  }

  listArtifactReadyForReconciliation(
    limit = 100,
  ): Promise<SealedDeploymentDelivery[]> {
    if (
      !this.tenantCtx.isPlatform() ||
      this.tenantCtx.getTenantIdOrPlatform() !== null
    ) {
      throw new Error(
        "Sealed-delivery reconciliation requires a system tenant frame",
      );
    }
    return this.unscoped()
      .createQueryBuilder("delivery")
      .innerJoin("delivery.acquiredDeployment", "acquisition")
      .leftJoin("acquisition.resourcePackBuild", "build")
      // Only a delivery the ledger still owes: a failed or superseded one is never pushed.
      .innerJoin("delivery.deploymentDelivery", "ledger")
      .where("delivery.sealStatus = :status", {
        status: SEALED_DEPLOYMENT_DELIVERY_STATUS.PENDING_SEAL,
      })
      .andWhere("ledger.status IN (:...owed)", { owed: ["pending", "delivering", "delivered", "staged"] })
      .andWhere("delivery.installationId IS NOT NULL")
      .andWhere(
        `(acquisition.resourcePackBuildId IS NULL OR (
          build.status = 'succeeded'
          AND build.artifactId IS NOT NULL
          AND "acquisition"."resource_pack_artifact_id" = "build"."artifact_id"
        ))`,
      )
      .orderBy("delivery.requestedAt", "ASC")
      .limit(Math.min(Math.max(limit, 1), 1_000))
      .getMany();
  }

  async acknowledge(input: {
    deploymentDeliveryId: string;
    serverId: string;
    installationId: string;
    runtimeSnapshotContentHash: string;
    status: "staged" | "applied" | "failed" | "deferred";
    sealError: Record<string, unknown> | null;
  }): Promise<boolean> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      // Publication and acknowledgements share the server lock. Both ledgers commit together.
      const server = await manager.findOne(Server, {
        where: { id: input.serverId, tenantId },
        lock: { mode: "pessimistic_write" },
      });
      if (!server) return false;
      const sealed = await manager.findOne(SealedDeploymentDelivery, {
        where: {
          tenantId,
          deploymentDeliveryId: input.deploymentDeliveryId,
          serverId: input.serverId,
          installationId: input.installationId,
          runtimeSnapshotContentHash: input.runtimeSnapshotContentHash,
        },
      });
      const delivery = await manager.findOne(DeploymentDelivery, {
        where: {
          id: input.deploymentDeliveryId,
          tenantId,
          serverId: input.serverId,
        },
      });
      if (!sealed || !delivery || delivery.status === "superseded")
        return false;
      if (
        input.status === "applied" &&
        sealed.sealStatus === "applied" &&
        delivery.status === "applied"
      ) {
        return true;
      }
      if (
        !(ACKABLE_STATUSES as readonly string[]).includes(sealed.sealStatus) ||
        !["pending", "delivering", "delivered", "staged"].includes(
          delivery.status,
        )
      )
        return false;
      if (input.status === "deferred") {
        if (sealed.sealStatus === "staged" || delivery.status === "staged")
          return false;
        await manager.update(
          DeploymentDelivery,
          { id: delivery.id, tenantId },
          {
            lastError: {
              code: "server-restart-required",
              message:
                "Restart the server: the publication will resume automatically.",
            },
          },
        );
        return true;
      }
      await manager.update(
        SealedDeploymentDelivery,
        { id: sealed.id, tenantId },
        {
          sealStatus: input.status,
          sealError: input.sealError as never,
        },
      );
      await manager.update(
        DeploymentDelivery,
        { id: delivery.id, tenantId },
        {
          status: input.status,
          lastError: input.sealError as never,
        },
      );
      return true;
    });
  }

  /**
   * Distinct servers of the frame's tenant with at least one `applied` delivery: a plugin
   * acknowledged the content as running. A server
   * enrolled but never deployed does not count.
   */
  async countServersWithAppliedDelivery(): Promise<number> {
    const row = await this.scopedQueryBuilder("delivery")
      .select("COUNT(DISTINCT delivery.serverId)", "count")
      .andWhere("delivery.sealStatus = :applied", { applied: SEALED_DEPLOYMENT_DELIVERY_STATUS.APPLIED })
      .getRawOne<{ count: string }>();
    return Number(row?.count ?? 0);
  }

  /**
   * Distinct servers of the frame's tenant with an `applied` delivery whose runtime snapshot holds
   * an NPC placement node. The snapshot is the
   * exact content the plugin acknowledged; an NPC placement compiles to a resource of an NPC kind
   * keyed `…placement/<key>` (`runtimeKey("direct", "placement", key)`), which is how publication
   * review finds an NPC's owner too. A definition alone (`…component/…`) runs nothing.
   */
  async countServersWithAppliedNpcPlacement(): Promise<number> {
    const row = await this.scopedQueryBuilder("delivery")
      .innerJoin("delivery.acquiredDeployment", "deployment")
      .innerJoin("runtime_snapshots", "snapshot", "snapshot.id = deployment.runtime_snapshot_id")
      .select("COUNT(DISTINCT delivery.serverId)", "count")
      .andWhere("delivery.sealStatus = :applied", { applied: SEALED_DEPLOYMENT_DELIVERY_STATUS.APPLIED })
      .andWhere(
        `EXISTS (
          SELECT 1 FROM jsonb_array_elements(snapshot.manifest -> 'resources') AS resource
          WHERE resource ->> 'kind' IN (:...npcKinds) AND resource ->> 'key' LIKE '%placement/%'
        )`,
        { npcKinds: NPC_RUNTIME_KINDS },
      )
      .getRawOne<{ count: string }>();
    return Number(row?.count ?? 0);
  }

  private async requireById(id: string): Promise<SealedDeploymentDelivery> {
    const delivery = await this.findOneBy({ id });
    if (!delivery)
      throw new Error(`Sealed delivery ${id} was not found after update.`);
    return delivery;
  }
}
