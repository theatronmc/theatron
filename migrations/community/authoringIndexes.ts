export const authoringIndexes = String.raw`
ALTER TABLE ONLY public.bedrock_pack_artifacts
    ADD CONSTRAINT "PK_bedrock_pack_artifacts" PRIMARY KEY (id);

ALTER TABLE ONLY public.library_chapters
    ADD CONSTRAINT "PK_library_chapters" PRIMARY KEY (id);

ALTER TABLE ONLY public.resource_pack_artifacts
    ADD CONSTRAINT "PK_resource_pack_artifacts" PRIMARY KEY (id);

ALTER TABLE ONLY public.resource_pack_builds
    ADD CONSTRAINT "PK_resource_pack_builds" PRIMARY KEY (id);

ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT "UQ_acquired_deployments_server_idempotency" UNIQUE (tenant_id, server_id, idempotency_key);

ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT "UQ_acquired_deployments_tenant_id_pair" UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.authoring_scenarios
    ADD CONSTRAINT "UQ_authoring_scenarios_tenant_id_pair" UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.bedrock_pack_artifacts
    ADD CONSTRAINT "UQ_bedrock_pack_artifacts_content" UNIQUE (exact_target, pack_sha256, mappings_sha256);

ALTER TABLE ONLY public.composition_item_refs
    ADD CONSTRAINT "UQ_composition_item_refs_composition_definition" UNIQUE (composition_id, definition_id);

ALTER TABLE ONLY public.composition_scenario_refs
    ADD CONSTRAINT "UQ_composition_scenario_refs_composition_version" UNIQUE (composition_id, scenario_version_id);

ALTER TABLE ONLY public.content_definitions
    ADD CONSTRAINT "UQ_content_definitions_tenant_id_pair" UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.content_definitions
    ADD CONSTRAINT "UQ_content_definitions_tenant_key" UNIQUE (tenant_id, content_key);

ALTER TABLE ONLY public.node_command_receipts
    ADD CONSTRAINT "UQ_node_commands_request" UNIQUE (tenant_id, composition_id, request_id);

ALTER TABLE ONLY public.resource_pack_artifacts
    ADD CONSTRAINT "UQ_resource_pack_artifacts_object_key" UNIQUE (object_key);

ALTER TABLE ONLY public.resource_pack_artifacts
    ADD CONSTRAINT "UQ_resource_pack_artifacts_target_sha256" UNIQUE (exact_target, artifact_sha256);

ALTER TABLE ONLY public.resource_pack_builds
    ADD CONSTRAINT "UQ_resource_pack_builds_tenant_id_pair" UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.resource_pack_builds
    ADD CONSTRAINT "UQ_resource_pack_builds_tenant_server_identity" UNIQUE (tenant_id, server_id, build_identity);

ALTER TABLE ONLY public.runtime_snapshots
    ADD CONSTRAINT "UQ_runtime_snapshots_content_hash" UNIQUE (content_hash);

ALTER TABLE ONLY public.scenario_versions
    ADD CONSTRAINT "UQ_scenario_versions_scenario_version" UNIQUE (scenario_id, version);

ALTER TABLE ONLY public.scenario_versions
    ADD CONSTRAINT "UQ_scenario_versions_tenant_id_pair" UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.server_compositions
    ADD CONSTRAINT "UQ_server_compositions_server" UNIQUE (server_id);

ALTER TABLE ONLY public.server_compositions
    ADD CONSTRAINT "UQ_server_compositions_story_namespace" UNIQUE (story_namespace);

ALTER TABLE ONLY public.server_compositions
    ADD CONSTRAINT "UQ_server_compositions_tenant_id_pair" UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.acquired_deployments
    ADD CONSTRAINT acquired_deployments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.authoring_scenarios
    ADD CONSTRAINT authoring_scenarios_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.composition_components
    ADD CONSTRAINT composition_components_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.composition_item_refs
    ADD CONSTRAINT composition_item_refs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.composition_scenario_refs
    ADD CONSTRAINT composition_scenario_refs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.content_definitions
    ADD CONSTRAINT content_definitions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.definitions
    ADD CONSTRAINT definitions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.deployment_deliveries
    ADD CONSTRAINT deployment_deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.item_import_receipts
    ADD CONSTRAINT item_import_receipts_pkey PRIMARY KEY (tenant_id, operation_id, model_id);

ALTER TABLE ONLY public.item_import_receipts
    ADD CONSTRAINT item_import_receipts_tenant_id_definition_id_key UNIQUE (tenant_id, definition_id);

ALTER TABLE ONLY public.item_key_reservations
    ADD CONSTRAINT item_key_reservations_pkey PRIMARY KEY (tenant_id, resource_key);

ALTER TABLE ONLY public.item_key_reservations
    ADD CONSTRAINT item_key_reservations_tenant_id_definition_id_key UNIQUE (tenant_id, definition_id);

ALTER TABLE ONLY public.node_command_receipts
    ADD CONSTRAINT node_command_receipts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.placements
    ADD CONSTRAINT placements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.preset_skins
    ADD CONSTRAINT preset_skins_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.runtime_snapshots
    ADD CONSTRAINT runtime_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scenario_versions
    ADD CONSTRAINT scenario_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.server_compositions
    ADD CONSTRAINT server_compositions_pkey PRIMARY KEY (id);

CREATE INDEX "IDX_acquired_deployments_actor_user" ON public.acquired_deployments USING btree (actor_user_id);

CREATE INDEX "IDX_acquired_deployments_resource_pack_build" ON public.acquired_deployments USING btree (resource_pack_build_id);

CREATE INDEX "IDX_acquired_deployments_server" ON public.acquired_deployments USING btree (server_id);

CREATE INDEX "IDX_acquired_deployments_snapshot" ON public.acquired_deployments USING btree (runtime_snapshot_id);

CREATE INDEX "IDX_acquired_deployments_tenant" ON public.acquired_deployments USING btree (tenant_id);

CREATE INDEX "IDX_composition_components_composition" ON public.composition_components USING btree (composition_id);

CREATE INDEX "IDX_composition_components_page" ON public.composition_components USING btree (tenant_id, composition_id, kind, lower((label)::text), id) WHERE (deleted_at IS NULL);

CREATE INDEX "IDX_composition_components_resource_catalog" ON public.composition_components USING btree (tenant_id, composition_id, kind, key COLLATE "C") INCLUDE (label) WHERE (deleted_at IS NULL);

CREATE INDEX "IDX_composition_components_tenant" ON public.composition_components USING btree (tenant_id);

CREATE INDEX "IDX_composition_components_typed_resource_catalog" ON public.composition_components USING btree (tenant_id, composition_id, kind, ((body ->> 'type'::text)), key COLLATE "C") INCLUDE (label) WHERE (deleted_at IS NULL);

CREATE INDEX "IDX_composition_item_refs_tenant" ON public.composition_item_refs USING btree (tenant_id);

CREATE INDEX "IDX_composition_scenario_refs_composition" ON public.composition_scenario_refs USING btree (composition_id);

CREATE INDEX "IDX_composition_scenario_refs_tenant" ON public.composition_scenario_refs USING btree (tenant_id);

CREATE INDEX "IDX_content_definitions_origin_version" ON public.content_definitions USING btree (origin_product_version_id) WHERE (origin_product_version_id IS NOT NULL);

CREATE INDEX "IDX_content_definitions_platform_item_version" ON public.content_definitions USING btree (platform_item_version_id) WHERE (platform_item_version_id IS NOT NULL);

CREATE INDEX "IDX_content_definitions_tenant" ON public.content_definitions USING btree (tenant_id);

CREATE INDEX "IDX_definitions_scenario" ON public.definitions USING btree (scenario_id);

CREATE INDEX "IDX_definitions_tenant" ON public.definitions USING btree (tenant_id);

CREATE INDEX "IDX_deployment_deliveries_acquisition" ON public.deployment_deliveries USING btree (acquired_deployment_id);

CREATE INDEX "IDX_deployment_deliveries_server" ON public.deployment_deliveries USING btree (server_id);

CREATE INDEX "IDX_deployment_deliveries_tenant" ON public.deployment_deliveries USING btree (tenant_id);

CREATE INDEX "IDX_item_import_receipts_tenant" ON public.item_import_receipts USING btree (tenant_id);

CREATE INDEX "IDX_library_chapters_tenant_created" ON public.library_chapters USING btree (tenant_id, created_at DESC);

CREATE INDEX "IDX_placements_composition" ON public.placements USING btree (composition_id);

CREATE INDEX "IDX_placements_region_extension_catalog" ON public.placements USING btree (tenant_id, composition_id, (('direct:placement/'::text || (key)::text)) COLLATE "C") INCLUDE (label) WHERE (((kind)::text = 'region'::text) AND (schema_version = 2) AND (deleted_at IS NULL));

CREATE INDEX "IDX_placements_scenario_draft" ON public.placements USING btree (scenario_draft_id);

CREATE INDEX "IDX_placements_tenant" ON public.placements USING btree (tenant_id);

CREATE INDEX "IDX_preset_skins_available_label" ON public.preset_skins USING btree (available, label);

CREATE INDEX "IDX_preset_skins_category" ON public.preset_skins USING btree (category);

CREATE UNIQUE INDEX "IDX_preset_skins_source_hash" ON public.preset_skins USING btree (source_hash);

CREATE INDEX "IDX_preset_skins_subcategory" ON public.preset_skins USING btree (subcategory);

CREATE INDEX "IDX_resource_pack_builds_bedrock_artifact" ON public.resource_pack_builds USING btree (bedrock_artifact_id);

CREATE INDEX "IDX_resource_pack_builds_pending" ON public.resource_pack_builds USING btree (created_at) WHERE ((status)::text = 'pending'::text);

CREATE INDEX "IDX_resource_pack_builds_server" ON public.resource_pack_builds USING btree (tenant_id, server_id, requested_at DESC);

CREATE INDEX "IDX_resource_pack_builds_tenant" ON public.resource_pack_builds USING btree (tenant_id);

CREATE INDEX "IDX_scenario_versions_scenario" ON public.scenario_versions USING btree (scenario_id);

CREATE INDEX "IDX_scenario_versions_tenant" ON public.scenario_versions USING btree (tenant_id);

CREATE INDEX "IDX_server_compositions_tenant" ON public.server_compositions USING btree (tenant_id);

CREATE UNIQUE INDEX "UQ_assets_tenant_hash" ON public.assets USING btree (tenant_id, hash);

CREATE UNIQUE INDEX "UQ_authoring_scenarios_tenant_slug" ON public.authoring_scenarios USING btree (tenant_id, slug);

CREATE UNIQUE INDEX "UQ_composition_components_composition_key" ON public.composition_components USING btree (composition_id, key);

CREATE UNIQUE INDEX "UQ_composition_components_one_flow_book" ON public.composition_components USING btree (composition_id) WHERE ((kind)::text = 'flow-book'::text);

CREATE UNIQUE INDEX "UQ_content_definitions_origin_source" ON public.content_definitions USING btree (tenant_id, origin_source_ref) WHERE (origin_source_ref IS NOT NULL);

CREATE UNIQUE INDEX "UQ_definitions_scenario_kind_key" ON public.definitions USING btree (scenario_id, kind, key);

CREATE UNIQUE INDEX "UQ_library_chapters_tenant_content" ON public.library_chapters USING btree (tenant_id, content_sha256);

CREATE UNIQUE INDEX "UQ_placements_composition_key" ON public.placements USING btree (composition_id, key) WHERE (composition_id IS NOT NULL);

CREATE UNIQUE INDEX "UQ_placements_scenario_draft_key" ON public.placements USING btree (scenario_draft_id, key) WHERE (scenario_draft_id IS NOT NULL);

CREATE TRIGGER "TRG_acquired_deployments_review_immutable" BEFORE UPDATE ON public.acquired_deployments FOR EACH ROW EXECUTE FUNCTION public.refuse_acquired_deployment_review_mutation();

CREATE TRIGGER "TRG_runtime_snapshots_immutable" BEFORE DELETE OR UPDATE ON public.runtime_snapshots FOR EACH ROW EXECUTE FUNCTION public.refuse_runtime_snapshot_mutation();

CREATE TRIGGER "TRG_scenario_versions_immutable" BEFORE DELETE OR UPDATE ON public.scenario_versions FOR EACH ROW EXECUTE FUNCTION public.refuse_scenario_version_mutation();

CREATE TRIGGER item_definition_reserved_key BEFORE INSERT OR UPDATE ON public.content_definitions FOR EACH ROW EXECUTE FUNCTION public.enforce_item_key_reservation();
`;
