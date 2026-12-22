import { Inject, Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "engine/modules/tenancy";
import {
  DISPATCH_BUS,
  type DispatchBus,
  GATEWAY_PERMISSION_CATALOG,
  GATEWAY_PERMISSION_CATALOG_MANIFEST,
  GATEWAY_PERMISSION_CATALOG_PAGE,
  GATEWAY_PERMISSION_PROVIDER_STATUS,
  gatewayFrame,
  type GatewayPermissionCatalogEvent,
  type GatewayPermissionCatalogManifestEvent,
  type GatewayPermissionCatalogPageEvent,
  type GatewayPermissionProviderStatusEvent,
} from "engine/modules/gateway";
import { ServerPermissionStateRepository } from "engine/modules/permissions/database/repositories/server-permission-state.repository.ts";
import { PermissionDeploymentFinalizer } from "engine/modules/permissions/services/permission-deployment-finalizer.ts";
import { PermissionCatalogSyncRepository } from "engine/modules/permissions/database/repositories/permission-catalog-sync.repository.ts";

@Injectable()
export class PermissionProviderStatusListener {
  constructor(
    private readonly tenants: TenantContextService,
    private readonly states: ServerPermissionStateRepository,
    private readonly finalizer: PermissionDeploymentFinalizer,
    private readonly catalogSyncs: PermissionCatalogSyncRepository,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  @OnEvent(GATEWAY_PERMISSION_PROVIDER_STATUS)
  async observe(event: GatewayPermissionProviderStatusEvent): Promise<void> {
    await this.tenants.runAs(event.tenantId, undefined, async () => {
      await this.states.observeProvider(event.serverId, event.status);
      if (event.status.activeDeploymentId) {
        await this.finalizer.finalize(event.serverId, event.status.activeDeploymentId);
      }
    });
  }

  @OnEvent(GATEWAY_PERMISSION_CATALOG)
  async catalog(event: GatewayPermissionCatalogEvent): Promise<void> {
    await this.tenants.runAs(event.tenantId, undefined, () => this.states.observeCatalog(event.serverId, event.items));
  }

  @OnEvent(GATEWAY_PERMISSION_CATALOG_MANIFEST)
  manifest(event: GatewayPermissionCatalogManifestEvent): Promise<void> {
    return this.tenants.runAs(event.tenantId, undefined, async () => {
      const progress = await this.catalogSyncs.begin(event);
      await this.continueCatalog(event.serverId, event.syncId, progress);
    });
  }

  @OnEvent(GATEWAY_PERMISSION_CATALOG_PAGE)
  page(event: GatewayPermissionCatalogPageEvent): Promise<void> {
    return this.tenants.runAs(event.tenantId, undefined, async () => {
      const progress = await this.catalogSyncs.appendPage(event);
      await this.continueCatalog(event.serverId, event.syncId, progress);
    });
  }

  private continueCatalog(
    serverId: string,
    syncId: string,
    progress: { complete: boolean; nextPageIndex: number },
  ): Promise<boolean> {
    return this.bus.publish(
      serverId,
      gatewayFrame(
        progress.complete ? "permission.catalog.complete" : "permission.catalog.page.request",
        progress.complete ? { syncId } : { syncId, pageIndex: progress.nextPageIndex, pageSize: 100 },
      ),
    );
  }
}
