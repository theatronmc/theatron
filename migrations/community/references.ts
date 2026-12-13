export const references = String.raw`
ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT "FK_acquired_deployments_active_baseline" FOREIGN KEY (tenant_id, active_baseline_deployment_id) REFERENCES public.acquired_deployments(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT "FK_acquired_deployments_resource_pack_artifact" FOREIGN KEY (resource_pack_artifact_id) REFERENCES public.resource_pack_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT "FK_acquired_deployments_resource_pack_build" FOREIGN KEY (tenant_id, resource_pack_build_id) REFERENCES public.resource_pack_builds(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT "FK_acquired_deployments_runtime_snapshot" FOREIGN KEY (runtime_snapshot_id) REFERENCES public.runtime_snapshots(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT "FK_acquired_deployments_server_same_tenant" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT "FK_acquired_deployments_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.composition_components
    ADD CONSTRAINT "FK_composition_components_composition_same_tenant" FOREIGN KEY (tenant_id, composition_id) REFERENCES public.server_compositions(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.composition_components
    ADD CONSTRAINT "FK_composition_components_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.composition_item_refs
    ADD CONSTRAINT "FK_composition_item_refs_composition_same_tenant" FOREIGN KEY (tenant_id, composition_id) REFERENCES public.server_compositions(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.composition_item_refs
    ADD CONSTRAINT "FK_composition_item_refs_definition_same_tenant" FOREIGN KEY (tenant_id, definition_id) REFERENCES public.content_definitions(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.composition_scenario_refs
    ADD CONSTRAINT "FK_composition_scenario_refs_composition_same_tenant" FOREIGN KEY (tenant_id, composition_id) REFERENCES public.server_compositions(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.composition_scenario_refs
    ADD CONSTRAINT "FK_composition_scenario_refs_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.composition_scenario_refs
    ADD CONSTRAINT "FK_composition_scenario_refs_version_same_tenant" FOREIGN KEY (tenant_id, scenario_version_id) REFERENCES public.scenario_versions(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.content_definitions
    ADD CONSTRAINT "FK_content_definitions_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment_deliveries
    ADD CONSTRAINT "FK_deployment_deliveries_acquisition_same_tenant" FOREIGN KEY (tenant_id, acquired_deployment_id) REFERENCES public.acquired_deployments(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment_deliveries
    ADD CONSTRAINT "FK_deployment_deliveries_server_same_tenant" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment_deliveries
    ADD CONSTRAINT "FK_deployment_deliveries_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.node_command_receipts
    ADD CONSTRAINT "FK_node_commands_composition" FOREIGN KEY (tenant_id, composition_id) REFERENCES public.server_compositions(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.placements
    ADD CONSTRAINT "FK_placements_composition_same_tenant" FOREIGN KEY (tenant_id, composition_id) REFERENCES public.server_compositions(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.placements
    ADD CONSTRAINT "FK_placements_definition_same_tenant" FOREIGN KEY (tenant_id, definition_id) REFERENCES public.content_definitions(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.placements
    ADD CONSTRAINT "FK_placements_scenario_same_tenant" FOREIGN KEY (tenant_id, scenario_draft_id) REFERENCES public.authoring_scenarios(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.placements
    ADD CONSTRAINT "FK_placements_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.resource_pack_builds
    ADD CONSTRAINT "FK_resource_pack_builds_artifact" FOREIGN KEY (artifact_id) REFERENCES public.resource_pack_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.resource_pack_builds
    ADD CONSTRAINT "FK_resource_pack_builds_bedrock_artifact" FOREIGN KEY (bedrock_artifact_id) REFERENCES public.bedrock_pack_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.resource_pack_builds
    ADD CONSTRAINT "FK_resource_pack_builds_server" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.scenario_versions
    ADD CONSTRAINT "FK_scenario_versions_scenario_same_tenant" FOREIGN KEY (tenant_id, scenario_id) REFERENCES public.authoring_scenarios(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.scenario_versions
    ADD CONSTRAINT "FK_scenario_versions_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_compositions
    ADD CONSTRAINT "FK_server_compositions_server_same_tenant" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_compositions
    ADD CONSTRAINT "FK_server_compositions_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.authoring_scenarios
    ADD CONSTRAINT authoring_scenarios_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.definitions
    ADD CONSTRAINT definitions_scenario_id_fkey FOREIGN KEY (scenario_id) REFERENCES public.authoring_scenarios(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.definitions
    ADD CONSTRAINT definitions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.item_import_receipts
    ADD CONSTRAINT item_import_receipts_definition_id_fkey FOREIGN KEY (definition_id) REFERENCES public.content_definitions(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.item_import_receipts
    ADD CONSTRAINT item_import_receipts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.item_key_reservations
    ADD CONSTRAINT item_key_reservations_definition_id_fkey FOREIGN KEY (definition_id) REFERENCES public.content_definitions(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.item_key_reservations
    ADD CONSTRAINT item_key_reservations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.library_chapters
    ADD CONSTRAINT library_chapters_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bedrock_provider_sets
    ADD CONSTRAINT "FK_bedrock_provider_sets_floodgate" FOREIGN KEY (floodgate_artifact_id) REFERENCES public.bedrock_upstream_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.bedrock_provider_sets
    ADD CONSTRAINT "FK_bedrock_provider_sets_geyser" FOREIGN KEY (geyser_artifact_id) REFERENCES public.bedrock_upstream_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.bedrock_provider_sets
    ADD CONSTRAINT "FK_bedrock_provider_sets_viabackwards" FOREIGN KEY (viabackwards_artifact_id) REFERENCES public.bedrock_upstream_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.bedrock_provider_sets
    ADD CONSTRAINT "FK_bedrock_provider_sets_viaversion" FOREIGN KEY (viaversion_artifact_id) REFERENCES public.bedrock_upstream_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.bedrock_set_observations
    ADD CONSTRAINT "FK_bedrock_set_observations_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bedrock_set_observations
    ADD CONSTRAINT "FK_bedrock_set_observations_set" FOREIGN KEY (set_id) REFERENCES public.bedrock_provider_sets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_tools
    ADD CONSTRAINT "FK_server_tools_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_tools
    ADD CONSTRAINT "FK_server_tools_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_tools
    ADD CONSTRAINT "FK_server_tools_tool" FOREIGN KEY (tool_id) REFERENCES public.tools(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.servers
    ADD CONSTRAINT "FK_servers_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.plugin_release_targets
    ADD CONSTRAINT plugin_release_targets_release_id_fkey FOREIGN KEY (release_id) REFERENCES public.plugin_releases(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.server_extension_observed
    ADD CONSTRAINT "FK_extension_observed_installation" FOREIGN KEY (tenant_id, installation_id) REFERENCES public.server_installations(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.server_extension_observed
    ADD CONSTRAINT "FK_extension_observed_server" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_extension_observed
    ADD CONSTRAINT "FK_extension_observed_session" FOREIGN KEY (tenant_id, session_id) REFERENCES public.server_sessions(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.server_extension_desired
    ADD CONSTRAINT "FK_server_extension_desired_server" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_local_extensions
    ADD CONSTRAINT "FK_server_local_extensions_server" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.installation_enrollment_tokens
    ADD CONSTRAINT "FK_installation_enrollment_tokens_server_same_tenant" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.installation_enrollment_tokens
    ADD CONSTRAINT "FK_installation_enrollment_tokens_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.installation_proof_nonces
    ADD CONSTRAINT "FK_installation_proof_nonces_installation_same_tenant" FOREIGN KEY (tenant_id, installation_id) REFERENCES public.server_installations(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.installation_proof_nonces
    ADD CONSTRAINT "FK_installation_proof_nonces_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_deployment_assets
    ADD CONSTRAINT "FK_sealed_deployment_assets_acquisition_same_tenant" FOREIGN KEY (tenant_id, acquired_deployment_id) REFERENCES public.acquired_deployments(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_deployment_assets
    ADD CONSTRAINT "FK_sealed_deployment_assets_installation_same_tenant" FOREIGN KEY (tenant_id, installation_id) REFERENCES public.server_installations(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.sealed_deployment_assets
    ADD CONSTRAINT "FK_sealed_deployment_assets_server_same_tenant" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_deployment_assets
    ADD CONSTRAINT "FK_sealed_deployment_assets_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_deployment_deliveries
    ADD CONSTRAINT "FK_sealed_deployment_deliveries_acquisition_same_tenant" FOREIGN KEY (tenant_id, acquired_deployment_id) REFERENCES public.acquired_deployments(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_deployment_deliveries
    ADD CONSTRAINT "FK_sealed_deployment_deliveries_delivery" FOREIGN KEY (deployment_delivery_id) REFERENCES public.deployment_deliveries(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_deployment_deliveries
    ADD CONSTRAINT "FK_sealed_deployment_deliveries_installation_same_tenant" FOREIGN KEY (tenant_id, installation_id) REFERENCES public.server_installations(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.sealed_deployment_deliveries
    ADD CONSTRAINT "FK_sealed_deployment_deliveries_server_same_tenant" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_deployment_deliveries
    ADD CONSTRAINT "FK_sealed_deployment_deliveries_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_installations
    ADD CONSTRAINT "FK_server_installations_server_same_tenant" FOREIGN KEY (tenant_id, server_id) REFERENCES public.servers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_installations
    ADD CONSTRAINT "FK_server_installations_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_online_days
    ADD CONSTRAINT "FK_server_online_days_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_online_days
    ADD CONSTRAINT "FK_server_online_days_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_sessions
    ADD CONSTRAINT "FK_server_sessions_installation_same_tenant" FOREIGN KEY (tenant_id, installation_id) REFERENCES public.server_installations(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.server_sessions
    ADD CONSTRAINT "FK_server_sessions_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_sessions
    ADD CONSTRAINT "FK_server_sessions_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.intents
    ADD CONSTRAINT "FK_intents_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.intents
    ADD CONSTRAINT "FK_intents_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.permission_bindings
    ADD CONSTRAINT "FK_permission_bindings_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.permission_bindings
    ADD CONSTRAINT "FK_permission_bindings_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.permission_catalog_syncs
    ADD CONSTRAINT "FK_permission_catalog_syncs_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.permission_catalog_syncs
    ADD CONSTRAINT "FK_permission_catalog_syncs_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.permission_operations
    ADD CONSTRAINT "FK_permission_operations_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.permission_operations
    ADD CONSTRAINT "FK_permission_operations_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_permission_players
    ADD CONSTRAINT "FK_server_permission_players_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_permission_players
    ADD CONSTRAINT "FK_server_permission_players_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_permission_states
    ADD CONSTRAINT "FK_server_permission_states_server" FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server_permission_states
    ADD CONSTRAINT "FK_server_permission_states_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT "FK_refresh_tokens_user" FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tenant_memberships
    ADD CONSTRAINT "FK_tenant_memberships_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tenant_memberships
    ADD CONSTRAINT "FK_tenant_memberships_user" FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
`;
