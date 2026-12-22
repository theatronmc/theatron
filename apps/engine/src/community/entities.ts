import { AcquiredDeployment } from "engine/modules/authoring/database/entities/acquired-deployment.entity.ts";
import { Asset } from "engine/modules/authoring/database/entities/asset.entity.ts";
import { AuthoringScenario } from "engine/modules/authoring/database/entities/authoring-scenario.entity.ts";
import { BedrockPackArtifactEntity } from "engine/modules/authoring/database/entities/bedrock-pack-artifact.entity.ts";
import { BedrockProviderSet } from "engine/modules/core/database/entities/bedrock-provider-set.entity.ts";
import { BedrockSetObservation } from "engine/modules/core/database/entities/bedrock-set-observation.entity.ts";
import { BedrockUpstreamArtifact } from "engine/modules/core/database/entities/bedrock-upstream-artifact.entity.ts";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { CompositionItemRef } from "engine/modules/authoring/database/entities/composition-item-ref.entity.ts";
import { CompositionScenarioRef } from "engine/modules/authoring/database/entities/composition-scenario-ref.entity.ts";
import { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import { Definition } from "engine/modules/authoring/database/entities/definition.entity.ts";
import { DeploymentDelivery } from "engine/modules/authoring/database/entities/deployment-delivery.entity.ts";
import { ExtensionRelease } from "engine/modules/extension/database/entities/extension-release.entity.ts";
import { InstallationEnrollmentToken } from "engine/modules/gateway/database/entities/installation-enrollment-token.entity.ts";
import { InstallationProofNonce } from "engine/modules/gateway/database/entities/installation-proof-nonce.entity.ts";
import { Intent } from "engine/modules/intent/database/entities/intent.entity.ts";
import { ItemImportReceipt } from "engine/modules/authoring/database/entities/item-import-receipt.entity.ts";
import { ItemKeyReservation } from "engine/modules/authoring/database/entities/item-key-reservation.entity.ts";
import { LibraryChapter } from "engine/modules/authoring/database/entities/library-chapter.entity.ts";
import { NodeCommandReceipt } from "engine/modules/authoring/database/entities/node-command-receipt.entity.ts";
import { PermissionBinding } from "engine/modules/permissions/database/entities/permission-binding.entity.ts";
import { PermissionCatalogSync } from "engine/modules/permissions/database/entities/permission-catalog-sync.entity.ts";
import { PermissionOperation } from "engine/modules/permissions/database/entities/permission-operation.entity.ts";
import { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
import { PluginReleaseTarget } from "engine/modules/core/database/entities/plugin-release-target.entity.ts";
import { PluginRelease } from "engine/modules/core/database/entities/plugin-release.entity.ts";
import { PresetSkin } from "engine/modules/authoring/database/entities/preset-skin.entity.ts";
import { RefreshToken } from "engine/modules/identity/database/entities/refresh-token.entity.ts";
import { ResourcePackArtifactEntity } from "engine/modules/authoring/database/entities/resource-pack-artifact.entity.ts";
import { ResourcePackBuild } from "engine/modules/authoring/database/entities/resource-pack-build.entity.ts";
import { RuntimeSnapshot } from "engine/modules/authoring/database/entities/runtime-snapshot.entity.ts";
import { ScenarioVersion } from "engine/modules/authoring/database/entities/scenario-version.entity.ts";
import { SealedDeploymentAsset } from "engine/modules/gateway/database/entities/sealed-deployment-asset.entity.ts";
import { SealedDeploymentDelivery } from "engine/modules/gateway/database/entities/sealed-deployment-delivery.entity.ts";
import { ServerComposition } from "engine/modules/authoring/database/entities/server-composition.entity.ts";
import { ServerExtensionDesired } from "engine/modules/extension/database/entities/server-extension-desired.entity.ts";
import { ServerExtensionObserved } from "engine/modules/extension/database/entities/server-extension-observed.entity.ts";
import { ServerInstallation } from "engine/modules/gateway/database/entities/server-installation.entity.ts";
import { ServerLocalExtension } from "engine/modules/extension/database/entities/server-local-extension.entity.ts";
import { ServerPermissionPlayer } from "engine/modules/permissions/database/entities/server-permission-player.entity.ts";
import { ServerPermissionState } from "engine/modules/permissions/database/entities/server-permission-state.entity.ts";
import { ServerSession } from "engine/modules/gateway/database/entities/server-session.entity.ts";
import { ServerTool } from "engine/modules/core/database/entities/server-tool.entity.ts";
import { Server } from "engine/modules/core/database/entities/server.entity.ts";
import { TenantMembership } from "engine/modules/tenancy/database/entities/tenant-membership.entity.ts";
import { Tenant } from "engine/modules/tenancy/database/entities/tenant.entity.ts";
import { Tool } from "engine/modules/core/database/entities/tool.entity.ts";
import { User } from "engine/modules/identity/database/entities/user.entity.ts";

export const communityEntities = {
  acquired_deployments: AcquiredDeployment,
  assets: Asset,
  authoring_scenarios: AuthoringScenario,
  bedrock_pack_artifacts: BedrockPackArtifactEntity,
  bedrock_provider_sets: BedrockProviderSet,
  bedrock_set_observations: BedrockSetObservation,
  bedrock_upstream_artifacts: BedrockUpstreamArtifact,
  composition_components: CompositionComponent,
  composition_item_refs: CompositionItemRef,
  composition_scenario_refs: CompositionScenarioRef,
  content_definitions: ContentDefinition,
  definitions: Definition,
  deployment_deliveries: DeploymentDelivery,
  extension_releases: ExtensionRelease,
  installation_enrollment_tokens: InstallationEnrollmentToken,
  installation_proof_nonces: InstallationProofNonce,
  intents: Intent,
  item_import_receipts: ItemImportReceipt,
  item_key_reservations: ItemKeyReservation,
  library_chapters: LibraryChapter,
  node_command_receipts: NodeCommandReceipt,
  permission_bindings: PermissionBinding,
  permission_catalog_syncs: PermissionCatalogSync,
  permission_operations: PermissionOperation,
  placements: Placement,
  plugin_release_targets: PluginReleaseTarget,
  plugin_releases: PluginRelease,
  preset_skins: PresetSkin,
  refresh_tokens: RefreshToken,
  resource_pack_artifacts: ResourcePackArtifactEntity,
  resource_pack_builds: ResourcePackBuild,
  runtime_snapshots: RuntimeSnapshot,
  scenario_versions: ScenarioVersion,
  sealed_deployment_assets: SealedDeploymentAsset,
  sealed_deployment_deliveries: SealedDeploymentDelivery,
  server_compositions: ServerComposition,
  server_extension_desired: ServerExtensionDesired,
  server_extension_observed: ServerExtensionObserved,
  server_installations: ServerInstallation,
  server_local_extensions: ServerLocalExtension,
  server_permission_players: ServerPermissionPlayer,
  server_permission_states: ServerPermissionState,
  server_sessions: ServerSession,
  server_tools: ServerTool,
  servers: Server,
  tenant_memberships: TenantMembership,
  tenants: Tenant,
  tools: Tool,
  users: User,
};
