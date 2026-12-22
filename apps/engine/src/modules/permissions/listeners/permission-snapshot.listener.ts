import { Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "engine/modules/tenancy";
import {
  DISPATCH_BUS,
  type DispatchBus,
  GATEWAY_PERMISSION_SNAPSHOT_FAILED,
  GATEWAY_PERMISSION_SNAPSHOT_STRUCTURAL,
  GATEWAY_PERMISSION_SNAPSHOT_USERS,
  gatewayFrame,
  type GatewayPermissionSnapshotFailedEvent,
  type GatewayPermissionSnapshotStructuralEvent,
  type GatewayPermissionSnapshotUsersEvent,
} from "engine/modules/gateway";
import { PermissionReconciliationRepository } from "engine/modules/permissions/database/repositories/permission-reconciliation.repository.ts";
import { Inject } from "@nestjs/common";

@Injectable()
export class PermissionSnapshotListener {
  constructor(
    private readonly tenants: TenantContextService,
    private readonly reconciliation: PermissionReconciliationRepository,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  @OnEvent(GATEWAY_PERMISSION_SNAPSHOT_STRUCTURAL)
  structural(event: GatewayPermissionSnapshotStructuralEvent) {
    return this.tenants.runAs(event.tenantId, undefined, async () => {
      await this.reconciliation.ingestStructural({
        operationId: event.jobId,
        serverId: event.serverId,
        fingerprint: event.fingerprint,
        totalUsers: event.totalUsers,
        provider: event.state,
      });
      if (event.totalUsers > 0) await this.next(event.serverId, event.jobId, null);
      else await this.complete(event.serverId, event.jobId);
    });
  }

  @OnEvent(GATEWAY_PERMISSION_SNAPSHOT_USERS)
  users(event: GatewayPermissionSnapshotUsersEvent) {
    return this.tenants.runAs(event.tenantId, undefined, async () => {
      await this.reconciliation.ingestUsers({
        operationId: event.jobId,
        serverId: event.serverId,
        cursor: event.cursor,
        nextCursor: event.nextCursor,
        totalUsers: event.totalUsers,
        complete: event.complete,
        users: event.users,
      });
      if (!event.complete) await this.next(event.serverId, event.jobId, event.nextCursor);
      else await this.complete(event.serverId, event.jobId);
    });
  }

  @OnEvent(GATEWAY_PERMISSION_SNAPSHOT_FAILED)
  failed(event: GatewayPermissionSnapshotFailedEvent) {
    return this.tenants.runAs(event.tenantId, undefined, () => this.reconciliation.fail(event.jobId, event.reason));
  }

  private async next(serverId: string, jobId: string, cursor: string | null) {
    const delivered = await this.bus.publish(
      serverId,
      gatewayFrame("permission.snapshot.next", { jobId, cursor, pageSize: 100 }),
    );
    if (!delivered) await this.reconciliation.fail(jobId, "server-offline");
  }

  private complete(serverId: string, jobId: string) {
    return this.bus.publish(serverId, gatewayFrame("permission.snapshot.complete", { jobId }));
  }
}
