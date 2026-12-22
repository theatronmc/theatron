import { FlowPageExtensionCatalogRegistry } from "./ports/flow-page-extension-catalog.port.ts";
import { NodeInspectionService } from "./services/node-inspection.service.ts";
import { PageNodeCommandRepository } from "./database/repositories/page-node-command.repository.ts";
import { NodeCommandReceipt } from "./database/entities/node-command-receipt.entity.ts";
import { ItemMechanicPresetService } from "./services/item-mechanic-preset.service.ts";
import { ItemRecipePreflightService } from "./services/item-recipe-preflight.service.ts";
import { CompositionItemRefService } from "./services/composition-item-ref.service.ts";
import { CompositionItemRefRepository } from "./database/repositories/composition-item-ref.repository.ts";
import { CompositionItemRef } from "./database/entities/composition-item-ref.entity.ts";
import { ExtensionConversationResourcesProvider } from "./services/extension-conversation-resources.provider.ts";
import { ExtensionItemResourcesProvider } from "./services/extension-item-resources.provider.ts";
import { ExtensionNpcResourcesProvider } from "./services/extension-npc-resources.provider.ts";
import { ExtensionWorldPointResourcesProvider } from "./services/extension-world-point-resources.provider.ts";
import { ExtensionQuestRewardResourcesProvider } from "./services/extension-quest-reward-resources.provider.ts";
import { SpatialExtensionResourceRepository } from "./database/repositories/spatial-extension-resource.repository.ts";
import { ExtensionRegionResourcesProvider } from "./services/extension-region-resources.provider.ts";
import { RuntimeHostCapabilitiesRegistry } from "./services/runtime-host-capabilities.registry.ts";
import { GraphPublicationRepository } from "./database/repositories/graph-publication.repository.ts";
import { CharacterPageRepository } from "./database/repositories/character-page.repository.ts";
import { ExtensionQuestResourcesProvider } from "./services/extension-quest-resources.provider.ts";
import { ExtensionAuthoringResourcesProvider } from "./services/extension-authoring-resources.provider.ts";
import { SavedVariableUsageRepository } from "./database/repositories/saved-variable-usage.repository.ts";
import { ItemModelPreflightService } from "./services/item-model-preflight.service.ts";
import { GesturePackInputService } from "./services/gesture-pack-input.service.ts";
import { CatalogUnlockService } from "./services/catalog-unlock.service.ts";
import { ItemProductCopyService } from "./services/item-product-copy.service.ts";
import { OfficialCopyInstaller } from "./services/official-copy-installer.ts";
import { OfficialCopyLock } from "./services/official-copy-lock.ts";
import { ChapterLibraryController, ServerChapterController } from "./controllers/chapter-library.controller.ts";
import { LibraryChapter } from "./database/entities/library-chapter.entity.ts";
import { LibraryChapterRepository } from "./database/repositories/library-chapter.repository.ts";
import { ChapterInstallRepository } from "./database/repositories/chapter-install.repository.ts";
import { ChapterLibraryService } from "./services/chapter-library.service.ts";
import { NpcPageIndexService } from "./services/npc-page-index.service.ts";
import { ChapterInstallService } from "./services/chapter-install.service.ts";
import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { AuthoringScenario } from "./database/entities/authoring-scenario.entity.ts";
import { Definition } from "./database/entities/definition.entity.ts";
import { Asset } from "./database/entities/asset.entity.ts";
import { ContentDefinition } from "./database/entities/content-definition.entity.ts";
import { ServerComposition } from "./database/entities/server-composition.entity.ts";
import { CompositionComponent } from "./database/entities/composition-component.entity.ts";
import { Placement } from "./database/entities/placement.entity.ts";
import { ScenarioVersion } from "./database/entities/scenario-version.entity.ts";
import { CompositionScenarioRef } from "./database/entities/composition-scenario-ref.entity.ts";
import { ItemKeyReservation } from "./database/entities/item-key-reservation.entity.ts";
import { ItemImportReceipt } from "./database/entities/item-import-receipt.entity.ts";
import { ItemKeyReservationRepository } from "./database/repositories/item-key-reservation.repository.ts";
import { ItemImportReceiptRepository } from "./database/repositories/item-import-receipt.repository.ts";
import { RuntimeSnapshot } from "./database/entities/runtime-snapshot.entity.ts";
import { AcquiredDeployment } from "./database/entities/acquired-deployment.entity.ts";
import { DeploymentDelivery } from "./database/entities/deployment-delivery.entity.ts";
import { PresetSkin } from "./database/entities/preset-skin.entity.ts";
import { ResourcePackArtifactEntity } from "./database/entities/resource-pack-artifact.entity.ts";
import { BedrockPackArtifactEntity } from "./database/entities/bedrock-pack-artifact.entity.ts";
import { ResourcePackBuild } from "./database/entities/resource-pack-build.entity.ts";

import { AuthoringScenarioRepository } from "./database/repositories/authoring-scenario.repository.ts";
import { DefinitionRepository } from "./database/repositories/definition.repository.ts";
import { AssetRepository } from "./database/repositories/asset.repository.ts";
import { ContentDefinitionRepository } from "./database/repositories/content-definition.repository.ts";
import { ServerCompositionRepository } from "./database/repositories/server-composition.repository.ts";
import { CompositionComponentRepository } from "./database/repositories/composition-component.repository.ts";
import { PlacementRepository } from "./database/repositories/placement.repository.ts";
import { ScenarioVersionRepository } from "./database/repositories/scenario-version.repository.ts";
import { CompositionScenarioRefRepository } from "./database/repositories/composition-scenario-ref.repository.ts";
import { PublishCaptureRepository } from "./database/repositories/publish-capture.repository.ts";
import { RuntimeSnapshotRepository } from "./database/repositories/runtime-snapshot.repository.ts";
import { AcquiredDeploymentRepository } from "./database/repositories/acquired-deployment.repository.ts";
import { DeploymentDeliveryRepository } from "./database/repositories/deployment-delivery.repository.ts";
import { RuntimePublicationRepository } from "./database/repositories/runtime-publication.repository.ts";
import { CompositionSaveUnitRepository } from "./database/repositories/composition-save-unit.repository.ts";
import { FocusedAuthoringRepository } from "./database/repositories/focused-authoring.repository.ts";
import { PresetSkinInventory } from "./ports/preset-skin-inventory.ts";
import {
  CompositionComponentPages,
  ContentDefinitionReader,
  PlacementReader,
  PresetSkinLookup,
} from "./ports/authored-content-reads.ts";
import {
  AcquiredDeployments,
  DeploymentDeliveries,
  RuntimeSnapshots,
  StoredAssets,
} from "./ports/deployment-records.ts";
import { GraphPublications } from "./ports/graph-publications.ts";
import {
  BedrockPackArtifacts,
  BuildDeliveryOutcomes,
  ResourcePackArtifacts,
  ResourcePackBuildLedger,
} from "./ports/resource-pack-build-ledger.ts";
import { resourcePackLedgerProviders } from "./resource-pack-ledger.providers.ts";
import { PresetSkinRepository } from "./database/repositories/preset-skin.repository.ts";
import { ServerSettingsRepository } from "./database/repositories/server-settings.repository.ts";

import { ContentKindRegistry } from "./schemas/content-kind.registry.ts";
import { ModuleRegistry } from "./modules/module.registry.ts";
import { ScenarioService } from "./services/scenario.service.ts";
import { AssetService } from "./services/asset.service.ts";
import { LibraryDefinitionService } from "./services/library-definition.service.ts";
import { ServerCompositionService } from "./services/server-composition.service.ts";
import { CompositionComponentService } from "./services/composition-component.service.ts";
import { PlacementService } from "./services/placement.service.ts";
import { CompositionScenarioRefService } from "./services/composition-scenario-ref.service.ts";
import { ReferenceDiagnosticService } from "./services/reference-diagnostic.service.ts";
import { PublishCaptureService } from "./services/publish-capture.service.ts";
import { RuntimeKindCompilerRegistry } from "./services/runtime-kind-compiler.registry.ts";
import { RuntimeSnapshotCompilerService } from "./services/runtime-snapshot-compiler.service.ts";
import { ServerRuntimeContributorRegistry } from "./services/server-runtime-contributor.registry.ts";
import { RuntimePublishService } from "./services/runtime-publish.service.ts";
import { RuntimeCapabilityPreflightService } from "./services/runtime-capability-preflight.service.ts";
import { RuntimePublishReadService } from "./services/runtime-publish-read.service.ts";
import { PublicationReviewService } from "./services/publication-review.service.ts";
import { CompositionSaveUnitService } from "./services/composition-save-unit.service.ts";
import { CompositionAuthoringSnapshotService } from "./services/composition-authoring-snapshot.service.ts";
import { FocusedAuthoringService } from "./services/focused-authoring.service.ts";
import { WorldBindingPreflightService } from "./services/world-binding-preflight.service.ts";
import { AuthoringController } from "./controllers/authoring.controller.ts";
import { RuntimePublishController } from "./controllers/runtime-publish.controller.ts";
import { PresetSkinController } from "./controllers/preset-skin.controller.ts";
import { PresetSkinCatalogService } from "./services/preset-skin-catalog.service.ts";
import { ResourcePackInputService } from "./services/resource-pack-input.service.ts";
import { ProspectiveRuntimeCompilerService } from "./services/prospective-runtime-compiler.service.ts";

import { TenancyModule } from "engine/modules/tenancy";
import { S3Module } from "engine/modules/s3";
import { CoreModule } from "engine/modules/core";
import { isProductFeatureAvailable } from "@apeyron-engineering/product-features";

/**
 * The authoring workspace (ADR-0014, sprint 02): draft scenarios, the definitions inside
 * them, the content-kind registry, and content-addressed assets.
 *
 * ## What it does NOT import, and why that is the point
 *
 * `CoreModule` is imported only for Server Composition ownership: a Composition is server-bound
 * authoring state and has a real TypeORM relation to CORE's `Server`. Portable Definitions still
 * do not name a server, and PACKAGING keeps the stricter boundary that prevents server ids from
 * entering immutable scenario packages.
 *
 * `TenancyModule` for the isolation seam every repository sits on and the admin guard; it is
 * `@Global`, so `TenantContextService` resolves without re-listing. `S3Module` for asset
 * bytes.
 *
 * The services are EXPORTED because PACKAGING (a separate module, next slice) reads the
 * definitions this holds to freeze them into an immutable `ScenarioVersion`, and the
 * registry validates a body the same way on both sides of the publish.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AuthoringScenario,
      Definition,
      Asset,
      ContentDefinition,
      ServerComposition,
      CompositionComponent,
      NodeCommandReceipt,
      Placement,
      ScenarioVersion,
      CompositionScenarioRef,
      CompositionItemRef,
      ItemKeyReservation,
      ItemImportReceipt,
      RuntimeSnapshot,
      AcquiredDeployment,
      DeploymentDelivery,
      PresetSkin,
      ResourcePackArtifactEntity,
      BedrockPackArtifactEntity,
      ResourcePackBuild,
      LibraryChapter,
    ]),
    TenancyModule,
    S3Module,
    CoreModule,
  ],
  controllers: [
    AuthoringController,
    RuntimePublishController,
    PresetSkinController,
    ...(isProductFeatureAvailable("chapterLibrary") ? [ChapterLibraryController, ServerChapterController] : []),
  ],
  providers: [
    ItemMechanicPresetService,
    ItemRecipePreflightService,
    GraphPublicationRepository,
    { provide: GraphPublications, useExisting: GraphPublicationRepository },
    CharacterPageRepository,
    ExtensionAuthoringResourcesProvider,
    ExtensionItemResourcesProvider,
    ExtensionQuestResourcesProvider,
    ExtensionQuestRewardResourcesProvider,
    ExtensionRegionResourcesProvider,
    ExtensionWorldPointResourcesProvider,
    ExtensionNpcResourcesProvider,
    ExtensionConversationResourcesProvider,
    SpatialExtensionResourceRepository,
    AuthoringScenarioRepository,
    DefinitionRepository,
    AssetRepository,
    { provide: StoredAssets, useExisting: AssetRepository },
    ContentDefinitionRepository,
    { provide: ContentDefinitionReader, useExisting: ContentDefinitionRepository },
    ServerCompositionRepository,
    CompositionComponentRepository,
    { provide: CompositionComponentPages, useExisting: CompositionComponentRepository },
    PlacementRepository,
    { provide: PlacementReader, useExisting: PlacementRepository },
    ScenarioVersionRepository,
    CompositionScenarioRefRepository,
    CompositionItemRefRepository,
    ItemImportReceiptRepository,
    ItemKeyReservationRepository,
    PublishCaptureRepository,
    RuntimeSnapshotRepository,
    { provide: RuntimeSnapshots, useExisting: RuntimeSnapshotRepository },
    ...resourcePackLedgerProviders,
    { provide: AcquiredDeployments, useExisting: AcquiredDeploymentRepository },
    DeploymentDeliveryRepository,
    { provide: DeploymentDeliveries, useExisting: DeploymentDeliveryRepository },
    RuntimePublicationRepository,
    CompositionSaveUnitRepository,
    PageNodeCommandRepository,
    NodeInspectionService,
    SavedVariableUsageRepository,
    FocusedAuthoringRepository,
    PresetSkinRepository,
    { provide: PresetSkinLookup, useExisting: PresetSkinRepository },
    { provide: PresetSkinInventory, useExisting: PresetSkinRepository },
    ServerSettingsRepository,
    ContentKindRegistry,
    ModuleRegistry,
    ScenarioService,
    AssetService,
    LibraryDefinitionService,
    ServerCompositionService,
    CompositionComponentService,
    PlacementService,
    CompositionScenarioRefService,
    CompositionItemRefService,
    ReferenceDiagnosticService,
    PublishCaptureService,
    RuntimeKindCompilerRegistry,
    RuntimeSnapshotCompilerService,
    ServerRuntimeContributorRegistry,
    FlowPageExtensionCatalogRegistry,
    RuntimePublishService,
    RuntimeCapabilityPreflightService,
    RuntimeHostCapabilitiesRegistry,
    RuntimePublishReadService,
    PublicationReviewService,
    CompositionSaveUnitService,
    CompositionAuthoringSnapshotService,
    FocusedAuthoringService,
    WorldBindingPreflightService,
    PresetSkinCatalogService,
    ResourcePackInputService,
    ItemModelPreflightService,
    GesturePackInputService,
    ProspectiveRuntimeCompilerService,
    CatalogUnlockService,
    ItemProductCopyService,
    OfficialCopyInstaller,
    OfficialCopyLock,
    LibraryChapterRepository,
    ChapterInstallRepository,
    ChapterLibraryService,
    NpcPageIndexService,
    ChapterInstallService,
  ],
  exports: [
    ServerSettingsRepository,
    ItemProductCopyService,
    OfficialCopyInstaller,
    NodeInspectionService,
    GraphPublications,
    CharacterPageRepository,
    ScenarioService,
    ContentKindRegistry,
    ModuleRegistry,
    AuthoringScenarioRepository,
    DefinitionRepository,
    StoredAssets,
    ContentDefinitionReader,
    LibraryDefinitionService,
    ServerCompositionRepository,
    ServerCompositionService,
    CompositionComponentPages,
    CompositionComponentService,
    PlacementReader,
    PlacementService,
    ScenarioVersionRepository,
    CompositionScenarioRefRepository,
    CompositionItemRefRepository,
    CompositionScenarioRefService,
    CompositionItemRefService,
    PublishCaptureRepository,
    RuntimeSnapshots,
    AcquiredDeployments,
    BuildDeliveryOutcomes,
    DeploymentDeliveries,
    RuntimePublicationRepository,
    ReferenceDiagnosticService,
    PublishCaptureService,
    RuntimeKindCompilerRegistry,
    RuntimeSnapshotCompilerService,
    ServerRuntimeContributorRegistry,
    FlowPageExtensionCatalogRegistry,
    RuntimePublishService,
    RuntimeCapabilityPreflightService,
    RuntimeHostCapabilitiesRegistry,
    RuntimePublishReadService,
    PublicationReviewService,
    FocusedAuthoringService,
    CompositionSaveUnitService,
    PresetSkinInventory,
    PresetSkinLookup,
    PresetSkinCatalogService,
    ResourcePackInputService,
    ResourcePackArtifacts,
    BedrockPackArtifacts,
    ResourcePackBuildLedger,
    CatalogUnlockService,
    // The chapter library's tools (Sprint 153d) run the same services as its routes.
    ChapterLibraryService,
    NpcPageIndexService,
    ChapterInstallService,
  ],
})
export class AuthoringModule {}
