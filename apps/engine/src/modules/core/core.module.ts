import { ItemMechanicCatalogRegistry } from "./services/item-mechanic-catalog.registry.ts";
import { ExtensionResourceRegistry } from "./services/extension-resource.registry.ts";
import { ServerModuleRequirementsRegistry } from "./services/server-module-requirements.registry.ts";
import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { Server } from "./database/entities/server.entity.ts";
import { Tool } from "./database/entities/tool.entity.ts";
import { ServerTool } from "./database/entities/server-tool.entity.ts";
import { PluginRelease } from "./database/entities/plugin-release.entity.ts";
import { PluginReleaseTarget } from "./database/entities/plugin-release-target.entity.ts";
import { BedrockUpstreamArtifact } from "./database/entities/bedrock-upstream-artifact.entity.ts";
import { BedrockProviderSet } from "./database/entities/bedrock-provider-set.entity.ts";
import { BedrockSetObservation } from "./database/entities/bedrock-set-observation.entity.ts";

import { ServerRepository } from "./database/repositories/server.repository.ts";
import { ToolRepository } from "./database/repositories/tool.repository.ts";
import { ServerToolRepository } from "./database/repositories/server-tool.repository.ts";
import { PluginReleaseRepository } from "./database/repositories/plugin-release.repository.ts";
import { PlatformOverviewRepository } from "./database/repositories/platform-overview.repository.ts";
import { TenantFleetRepository } from "./database/repositories/tenant-fleet.repository.ts";
import { BedrockUpstreamArtifactRepository } from "./database/repositories/bedrock-upstream-artifact.repository.ts";
import { BedrockProviderSetRepository } from "./database/repositories/bedrock-provider-set.repository.ts";
import { BedrockSetObservationRepository } from "./database/repositories/bedrock-set-observation.repository.ts";

import { ServerService } from "./services/server.service.ts";
import { ToolService } from "./services/tool.service.ts";
import { PluginReleaseService } from "./services/plugin-release.service.ts";
import { TenantFleetService } from "./services/tenant-fleet.service.ts";
import { BedrockPlanService } from "./services/bedrock-plan.service.ts";
import { BedrockRolloutService } from "./services/bedrock-rollout.service.ts";

import { ServerController } from "./controllers/server.controller.ts";
import { UploadController } from "./controllers/upload.controller.ts";
import { InstanceDiscoveryController } from "./controllers/instance-discovery.controller.ts";
import { PluginReleaseTenantController } from "./controllers/plugin-release.controller.ts";
import { AssetUploadService } from "./services/asset-upload.service.ts";
import { ServerCapacityReconciler } from "./limits/server-capacity-reconciler.listener.ts";

import { TenancyModule } from "engine/modules/tenancy";
import { BedrockProviderSets } from "./ports/bedrock-provider-sets.ts";
import { BedrockUpstreamArtifacts } from "./ports/bedrock-upstream-artifacts.ts";
import { PlatformOverview } from "./ports/platform-overview.ts";
import { ServerReports } from "./ports/server-reports.ts";
import { BedrockRelayPorts } from "./ports/bedrock-relay-ports.ts";

/** Transitional fleet infrastructure. Authored content belongs to modules/authoring. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Server,
      Tool,
      ServerTool,
      PluginRelease,
      PluginReleaseTarget,
      BedrockUpstreamArtifact,
      BedrockProviderSet,
      BedrockSetObservation,
    ]),
    TenancyModule,
  ],
  controllers: [ServerController, UploadController, InstanceDiscoveryController, PluginReleaseTenantController],
  providers: [
    ServerRepository,
    { provide: ServerReports, useExisting: ServerRepository },
    { provide: BedrockRelayPorts, useExisting: ServerRepository },
    ToolRepository,
    ServerToolRepository,
    PluginReleaseRepository,
    PlatformOverviewRepository,
    TenantFleetRepository,

    ServerService,
    ToolService,
    AssetUploadService,
    PluginReleaseService,
    ServerModuleRequirementsRegistry,
    ExtensionResourceRegistry,
    ItemMechanicCatalogRegistry,
    TenantFleetService,
    // Reconciles a tenant's active servers to its new `servers.max` on `workspace.policy.changed`.
    ServerCapacityReconciler,
    BedrockUpstreamArtifactRepository,
    BedrockProviderSetRepository,
    { provide: BedrockUpstreamArtifacts, useExisting: BedrockUpstreamArtifactRepository },
    { provide: BedrockProviderSets, useExisting: BedrockProviderSetRepository },
    { provide: PlatformOverview, useExisting: PlatformOverviewRepository },
    BedrockSetObservationRepository,
    BedrockPlanService,
    BedrockRolloutService,
  ],
  exports: [
    BedrockUpstreamArtifacts,
    BedrockProviderSets,
    PlatformOverview,
    TenantFleetService,
    ServerService,
    ToolService,
    // Exported for sprint 20's link resolution (GATEWAY consumes it to notify servers).
    PluginReleaseService,
    // GATEWAY: the link state's Bedrock status, and the heartbeat's Bedrock evidence (ADR-0147).
    BedrockPlanService,
    BedrockRolloutService,
    ServerModuleRequirementsRegistry,
    ExtensionResourceRegistry,
    ItemMechanicCatalogRegistry,
    ServerReports,
    BedrockRelayPorts,
    // ADR-0024: `WorldUploadController` injects it for `api/world/uploads`. It moved here
    // from MINECRAFT_MODULE when the dashboard gained the same authoring screens —
    // MINECRAFT may import CORE, never the reverse, so CORE is the only place one
    // implementation can serve both surfaces.
    AssetUploadService,
  ],
})
export class CoreModule {}
