import { FlowPageExtensionCatalogService } from "./services/flow-page-extension-catalog.service.ts";
import { ItemMechanicCatalogService } from "./services/item-mechanic-catalog.service.ts";
import { ExtensionResourceController } from "./controllers/extension-resource.controller.ts";
import { ExtensionResourceCatalogService } from "./services/extension-resource-catalog.service.ts";
import { AuthoringModule } from "engine/modules/authoring";
import { Transactions } from "engine/shared/transactions.ts";
import { ExtensionGraphPublicationService } from "./services/extension-graph-publication.service.ts";
import { ExtensionGraphController } from "./controllers/extension-graph.controller.ts";
import { ExtensionGraphValidationService } from "./services/extension-graph-validation.service.ts";
import { ExtensionResourceValidationService } from "./services/extension-resource-validation.service.ts";
import { ExtensionEntryController } from "./controllers/extension-entry.controller.ts";
import { ExtensionEntryService } from "./services/extension-entry.service.ts";
import { ExtensionModuleRequirementsProvider } from "./services/extension-module-requirements.provider.ts";
import { GatewayModule } from "engine/modules/gateway";
import { ServerExtensionObserved } from "./database/entities/server-extension-observed.entity.ts";
import { ServerLocalExtension } from "./database/entities/server-local-extension.entity.ts";
import { ServerLocalExtensionRepository } from "./database/repositories/server-local-extension.repository.ts";
import { ExtensionRuntimeRepository } from "./database/repositories/extension-runtime.repository.ts";
import { ExtensionRuntimeService } from "./services/extension-runtime.service.ts";
import { ExtensionRuntimeController } from "./controllers/extension-runtime.controller.ts";
import { CoreModule } from "engine/modules/core";
import { ServerExtensionDesired } from "./database/entities/server-extension-desired.entity.ts";
import { ServerExtensionDesiredRepository } from "./database/repositories/server-extension-desired.repository.ts";
import { ExtensionInstallationService } from "./services/extension-installation.service.ts";
import { ExtensionInstallationController } from "./controllers/extension-installation.controller.ts";
import { Module, forwardRef } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ExtensionRelease } from "./database/entities/extension-release.entity.ts";
import { ExtensionReleaseRepository } from "./database/repositories/extension-release.repository.ts";
import { ExtensionCatalogService } from "./services/extension-catalog.service.ts";
import { FirstPartyExtensionReconciler } from "./listeners/first-party-extension-reconciler.listener.ts";
import { LivePublicationRepublisher } from "./listeners/live-publication-republisher.listener.ts";

@Module({
  imports: [
    forwardRef(() => AuthoringModule),
    GatewayModule,
    forwardRef(() => CoreModule),
    TypeOrmModule.forFeature([ExtensionRelease, ServerExtensionDesired, ServerExtensionObserved, ServerLocalExtension]),
  ],
  controllers: [
    ExtensionResourceController,
    ExtensionGraphController,
    ExtensionEntryController,
    ExtensionRuntimeController,
    ExtensionInstallationController,
  ],
  providers: [
    Transactions,
    FlowPageExtensionCatalogService,
    ItemMechanicCatalogService,
    ExtensionResourceCatalogService,
    ExtensionGraphPublicationService,
    ExtensionGraphValidationService,
    ExtensionResourceValidationService,
    ExtensionEntryService,
    ExtensionModuleRequirementsProvider,
    ExtensionRuntimeRepository,
    ExtensionRuntimeService,
    ServerExtensionDesiredRepository,
    ServerLocalExtensionRepository,
    ExtensionInstallationService,
    ExtensionReleaseRepository,
    ExtensionCatalogService,
    FirstPartyExtensionReconciler,
    LivePublicationRepublisher,
  ],
  exports: [
    ExtensionGraphValidationService,
    ExtensionEntryService,
    ExtensionCatalogService,
    ExtensionInstallationService,
  ],
})
export class ExtensionModule {}
