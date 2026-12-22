/** @public */
export { AuthoringModule } from "engine/modules/authoring/authoring.module.ts";
/** @public */
export { AuthoringController } from "engine/modules/authoring/controllers/authoring.controller.ts";
/** @public */
export { PresetSkinController } from "engine/modules/authoring/controllers/preset-skin.controller.ts";
export { AcquiredDeployment } from "engine/modules/authoring/database/entities/acquired-deployment.entity.ts";
export type { BedrockPackArtifactEntity } from "engine/modules/authoring/database/entities/bedrock-pack-artifact.entity.ts";
/** @public */
export type { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
/** @public */
export type { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
export {
  DEPLOYMENT_DELIVERY_STATUS,
  DeploymentDelivery,
} from "engine/modules/authoring/database/entities/deployment-delivery.entity.ts";
/** @public */
export type { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
export type { ResourcePackBuild } from "engine/modules/authoring/database/entities/resource-pack-build.entity.ts";
/** @public */
export { tenantAssetKey } from "engine/modules/authoring/domain/asset-storage.ts";
/** @public */
export type { CatalogLocks, CatalogPackRef } from "engine/modules/authoring/domain/catalog-locks.ts";
export { catalogChanged } from "engine/modules/authoring/domain/catalog-locks.ts";
/** @public */
export { newNodeFeatureIssues } from "engine/modules/authoring/domain/node-feature-admission.ts";
/** @public */
export { findLockedChange, rewriteItemKey } from "engine/modules/authoring/domain/official-copy.ts";
export {
  buildFailureMessage,
  buildRetryable,
  PLAN_SIZE_FAILURE,
} from "engine/modules/authoring/domain/resource-pack-build-failure.ts";
/** @public */
export type { NodeListQueryDto } from "engine/modules/authoring/dtos/node-inspection.dto.ts";
/** @public */
export {
  bookCommandsSchema,
  pageNodeCommandsSchema,
  pageNodeCreationCommandsSchema,
} from "engine/modules/authoring/dtos/page-node-command.dto.ts";
export {
  RESOURCE_PACK_BUILD_REQUESTED,
  RESOURCE_PACK_BUILD_RESOLVED,
  type ResourcePackBuildRequestedEvent,
  type ResourcePackBuildResolvedEvent,
  RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED,
  type RuntimeDeploymentDeliveryRequestedEvent,
} from "engine/modules/authoring/events/runtime-publication.events.ts";
export {
  WORLD_CATALOG_REQUESTED,
  type WorldCatalogRequestedEvent,
  type WorldCatalogRequestedResult,
} from "engine/modules/authoring/events/world-catalog-query.events.ts";
/** @public */
export { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
/** @public */
export {
  CompositionComponentPages,
  ContentDefinitionReader,
  PlacementReader,
  PresetSkinLookup,
} from "engine/modules/authoring/ports/authored-content-reads.ts";
/** @public */
export { CATALOG_ACCESS, type CatalogAccess } from "engine/modules/authoring/ports/catalog-access.port.ts";
export {
  AcquiredDeployments,
  DeploymentDeliveries,
  RuntimeSnapshots,
  StoredAssets,
} from "engine/modules/authoring/ports/deployment-records.ts";
export {
  type FlowPageExtensionCatalogProvider,
  type FlowPageExtensionCatalogQuery,
  FlowPageExtensionCatalogRegistry,
} from "engine/modules/authoring/ports/flow-page-extension-catalog.port.ts";
export {
  type ExtensionPageNodeSource,
  flowPageGraphPath,
  flowPageNodeDetails,
  flowPageNodePath,
  globalFlowPageNode,
} from "engine/modules/authoring/ports/flow-page-paths.port.ts";
export { GraphPublications } from "engine/modules/authoring/ports/graph-publications.ts";
/** @public */
export { OfficialCopySource, type OfficialItemVersion } from "engine/modules/authoring/ports/official-copy-source.ts";
export {
  BedrockPackArtifacts,
  BuildDeliveryOutcomes,
  ResourcePackArtifacts,
  ResourcePackBuildLedger,
} from "engine/modules/authoring/ports/resource-pack-build-ledger.ts";
/** @public */
export { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
/** @public */
export { variableBodySchema } from "engine/modules/authoring/schemas/kinds/variable.kind.ts";
/** @public */
export { CatalogUnlockService } from "engine/modules/authoring/services/catalog-unlock.service.ts";
/** @public */
export { ChapterInstallService } from "engine/modules/authoring/services/chapter-install.service.ts";
/** @public */
export { ChapterLibraryService } from "engine/modules/authoring/services/chapter-library.service.ts";
/** @public */
export { CompositionComponentService } from "engine/modules/authoring/services/composition-component.service.ts";
/** @public */
export { CompositionSaveUnitService } from "engine/modules/authoring/services/composition-save-unit.service.ts";
/** @public */
export { FocusedAuthoringService } from "engine/modules/authoring/services/focused-authoring.service.ts";
/** @public */
export type { OfficialItemCopy } from "engine/modules/authoring/services/item-product-copy.service.ts";
export {
  CopyEditedMeanwhile,
  type ItemProductCopyService,
} from "engine/modules/authoring/services/item-product-copy.service.ts";
/** @public */
export { NodeInspectionService } from "engine/modules/authoring/services/node-inspection.service.ts";
/** @public */
export { NpcPageIndexService } from "engine/modules/authoring/services/npc-page-index.service.ts";
/** @public */
export { OfficialCopyInstaller } from "engine/modules/authoring/services/official-copy-installer.ts";
export { compileConversationResources } from "engine/modules/authoring/services/runtime-compilation/conversations.ts";
export {
  compileGlobalFlowGraphs,
  type GlobalFlowProgram,
} from "engine/modules/authoring/services/runtime-compilation/global-flow-graphs.ts";
export {
  type ItemInteractionProgram,
  itemInteractionPrograms,
  validateItemInteractionProgram,
} from "engine/modules/authoring/services/runtime-compilation/item-interaction-programs.ts";
export { compileQuestCompletionGraph } from "engine/modules/authoring/services/runtime-compilation/quest-completion-graphs.ts";
export {
  compileScopedFlowGraphs,
  type ScopedFlowProgram,
} from "engine/modules/authoring/services/runtime-compilation/scoped-flow-graphs.ts";
export { validateScopedFlows } from "engine/modules/authoring/services/runtime-compilation/scoped-flow-validation.ts";
/** @public */
export { objectiveRequiredFieldIssues } from "engine/modules/authoring/services/runtime-compilation/story.ts";
export { RuntimeHostCapabilitiesRegistry } from "engine/modules/authoring/services/runtime-host-capabilities.registry.ts";
export { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";
export {
  type LiveRepublishReason,
  type LiveRepublishResult,
  RuntimePublishService,
} from "engine/modules/authoring/services/runtime-publish.service.ts";
/** @public */
export { ServerCompositionService } from "engine/modules/authoring/services/server-composition.service.ts";
export {
  type ExtensionLockRef,
  type ServerRuntimeContribution,
  ServerRuntimeContributorRegistry,
  type ServerRuntimeRebind,
  type ServerRuntimeRebindOptions,
} from "engine/modules/authoring/services/server-runtime-contributor.registry.ts";
