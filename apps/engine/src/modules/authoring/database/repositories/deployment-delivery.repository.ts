import { Injectable } from "@nestjs/common";
import type { PublicationState } from "@apeyron-engineering/shared-types";
import { DataSource, In, type EntityManager } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { Server } from "engine/modules/core";
import {
  DEPLOYMENT_DELIVERY_STATUS,
  DeploymentDelivery,
  type DeploymentDeliveryStatus,
} from "engine/modules/authoring/database/entities/deployment-delivery.entity.ts";
import { AcquiredDeployment } from "engine/modules/authoring/database/entities/acquired-deployment.entity.ts";
import type { DeploymentDeliveries } from "engine/modules/authoring/ports/deployment-records.ts";

@Injectable()
export class DeploymentDeliveryRepository
  extends TenantScopedRepository<DeploymentDelivery>
  implements DeploymentDeliveries
{
  constructor(
    private readonly dataSource: DataSource,
    tenantCtx: TenantContextService,
  ) {
    super(dataSource.getRepository(DeploymentDelivery), tenantCtx);
  }

  findOnServer(id: string, serverId: string): Promise<DeploymentDelivery | null> {
    return this.findOneBy({ id, serverId });
  }

  findByServer(serverId: string): Promise<DeploymentDelivery[]> {
    return this.find({
      where: { serverId },
      relations: { acquiredDeployment: { runtimeSnapshot: true } },
      order: { requestedAt: "DESC" },
    });
  }

  createPending(input: { serverId: string; acquiredDeploymentId: string }): Promise<DeploymentDelivery> {
    return this.save({
      ...input,
      status: DEPLOYMENT_DELIVERY_STATUS.PENDING,
      attemptCount: 0,
    });
  }

  /** Creates at most one retry for the latest failed delivery, serialized with publication. */
  async retryLatestFailed(input: {
    serverId: string;
    acquiredDeploymentId: string;
    verifyBaseline: (state: PublicationState, manager: EntityManager) => Promise<void>;
  }): Promise<DeploymentDelivery | null> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      const server = await manager.findOne(Server, {
        where: { id: input.serverId, tenantId },
        lock: { mode: "pessimistic_write" },
      });
      if (!server) return null;
      const latestPublication = await manager.findOne(AcquiredDeployment, {
        where: { tenantId, serverId: input.serverId },
        order: { createdAt: "DESC" },
      });
      if (latestPublication?.id !== input.acquiredDeploymentId) return null;
      const latest = await manager.findOne(DeploymentDelivery, {
        where: {
          tenantId,
          serverId: input.serverId,
          acquiredDeploymentId: input.acquiredDeploymentId,
        },
        order: { updatedAt: "DESC", requestedAt: "DESC" },
      });
      if (!latest || latest.status !== DEPLOYMENT_DELIVERY_STATUS.FAILED) return null;
      await input.verifyBaseline(latestPublication.publicationState, manager);
      return manager.save(
        DeploymentDelivery,
        manager.create(DeploymentDelivery, {
          tenantId,
          serverId: input.serverId,
          acquiredDeploymentId: input.acquiredDeploymentId,
          status: DEPLOYMENT_DELIVERY_STATUS.PENDING,
          attemptCount: 0,
        }),
      );
    });
  }

  /** Creates one explicit re-delivery of the latest applied deployment, serialized per server. */
  async reconcileLatestApplied(input: {
    serverId: string;
    acquiredDeploymentId: string;
    verifyBaseline: (state: PublicationState, manager: EntityManager) => Promise<void>;
  }): Promise<DeploymentDelivery | null> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      const server = await manager.findOne(Server, {
        where: { id: input.serverId, tenantId },
        lock: { mode: "pessimistic_write" },
      });
      if (!server) return null;
      const inFlight = await manager.findOne(DeploymentDelivery, {
        where: {
          tenantId,
          serverId: input.serverId,
          status: In([
            DEPLOYMENT_DELIVERY_STATUS.PENDING,
            DEPLOYMENT_DELIVERY_STATUS.DELIVERING,
            DEPLOYMENT_DELIVERY_STATUS.STAGED,
            DEPLOYMENT_DELIVERY_STATUS.DELIVERED,
          ]),
        },
      });
      if (inFlight) return null;
      const latest = await manager.findOne(DeploymentDelivery, {
        where: { tenantId, serverId: input.serverId, acquiredDeploymentId: input.acquiredDeploymentId },
        order: { updatedAt: "DESC", requestedAt: "DESC" },
      });
      if (!latest || latest.status !== DEPLOYMENT_DELIVERY_STATUS.APPLIED) return null;
      const publication = await manager.findOneByOrFail(AcquiredDeployment, {
        id: input.acquiredDeploymentId,
        tenantId,
        serverId: input.serverId,
      });
      await input.verifyBaseline(publication.publicationState, manager);
      return manager.save(
        DeploymentDelivery,
        manager.create(DeploymentDelivery, {
          tenantId,
          serverId: input.serverId,
          acquiredDeploymentId: input.acquiredDeploymentId,
          status: DEPLOYMENT_DELIVERY_STATUS.PENDING,
          attemptCount: 0,
        }),
      );
    });
  }

  async markStatus(id: string, status: DeploymentDeliveryStatus): Promise<boolean> {
    if (status === DEPLOYMENT_DELIVERY_STATUS.APPLIED) {
      const tenantId = this.tenantCtx.requireTenantId();
      return this.dataSource.transaction(async (manager) => {
        const delivery = await manager.findOne(DeploymentDelivery, {
          where: { id, tenantId },
        });
        if (!delivery) return false;
        const server = await manager.findOne(Server, {
          where: { id: delivery.serverId, tenantId },
          lock: { mode: "pessimistic_write" },
        });
        if (!server) return false;
        return (await manager.update(DeploymentDelivery, { id, tenantId }, { status })).affected === 1;
      });
    }
    return (await this.update({ id }, { status })) > 0;
  }

  async markFailed(id: string, lastError: Record<string, unknown>): Promise<boolean> {
    return (
      (await this.update(
        {
          id,
          status: In([
            DEPLOYMENT_DELIVERY_STATUS.PENDING,
            DEPLOYMENT_DELIVERY_STATUS.DELIVERING,
            DEPLOYMENT_DELIVERY_STATUS.STAGED,
            DEPLOYMENT_DELIVERY_STATUS.DELIVERED,
          ]),
        },
        {
          status: DEPLOYMENT_DELIVERY_STATUS.FAILED,
          lastError: lastError as never,
        },
      )) > 0
    );
  }
}
