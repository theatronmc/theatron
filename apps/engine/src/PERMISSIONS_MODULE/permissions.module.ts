import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CoreModule } from "../CORE_MODULE/core.module.ts";
import { TenancyModule } from "../TENANCY_MODULE/tenancy.module.ts";
import { ServerPermissionState } from "./database/entities/server-permission-state.entity.ts";
import { ServerPermissionStateRepository } from "./database/repositories/server-permission-state.repository.ts";
import { PermissionCatalogSync } from "./database/entities/permission-catalog-sync.entity.ts";
import { PermissionCatalogSyncRepository } from "./database/repositories/permission-catalog-sync.repository.ts";
import { PermissionManagementController } from "./controllers/permission-management.controller.ts";
import { PermissionManagementService } from "./services/permission-management.service.ts";
import { GatewayModule } from "../GATEWAY_MODULE/gateway.module.ts";
import { PermissionProviderStatusListener } from "./listeners/permission-provider-status.listener.ts";
import { AuthoringModule } from "../AUTHORING_MODULE/authoring.module.ts";
import { PermissionRuntimeContributor } from "./services/permission-runtime.contributor.ts";
import { PermissionDeploymentAppliedListener } from "./listeners/permission-deployment-applied.listener.ts";
import { PermissionOperation } from "./database/entities/permission-operation.entity.ts";
import { PermissionBinding } from "./database/entities/permission-binding.entity.ts";
import { ServerPermissionPlayer } from "./database/entities/server-permission-player.entity.ts";
import { PermissionReconciliationRepository } from "./database/repositories/permission-reconciliation.repository.ts";
import { PermissionSnapshotListener } from "./listeners/permission-snapshot.listener.ts";
import { IntentModule } from "../INTENT_MODULE/intent.module.ts";
import { PermissionIntentPreflightRegistrar } from "./services/permission-intent-preflight.registrar.ts";
import { PermissionIntentResultListener } from "./listeners/permission-intent-result.listener.ts";
import { PermissionOperationRepository } from "./database/repositories/permission-operation.repository.ts";
import { PermissionBindingRepository } from "./database/repositories/permission-binding.repository.ts";
import { ServerPermissionPlayerRepository } from "./database/repositories/server-permission-player.repository.ts";
import { PermissionDeploymentFinalizer } from "./services/permission-deployment-finalizer.ts";

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ServerPermissionState,
      PermissionOperation,
      PermissionBinding,
      ServerPermissionPlayer,
      PermissionCatalogSync,
    ]),
    TenancyModule,
    CoreModule,
    GatewayModule,
    AuthoringModule,
    IntentModule,
  ],
  controllers: [PermissionManagementController],
  providers: [
    ServerPermissionStateRepository,
    PermissionOperationRepository,
    PermissionBindingRepository,
    ServerPermissionPlayerRepository,
    PermissionCatalogSyncRepository,
    PermissionReconciliationRepository,
    PermissionDeploymentFinalizer,
    PermissionManagementService,
    PermissionProviderStatusListener,
    PermissionRuntimeContributor,
    PermissionDeploymentAppliedListener,
    PermissionSnapshotListener,
    PermissionIntentPreflightRegistrar,
    PermissionIntentResultListener,
  ],
  exports: [PermissionManagementService, ServerPermissionStateRepository],
})
export class PermissionsModule {}
