export const authoring = String.raw`
CREATE TABLE public.acquired_deployments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    runtime_snapshot_id uuid NOT NULL,
    idempotency_key character varying(128) NOT NULL,
    source_hash character(64) NOT NULL,
    compiler_version character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_kind character varying(16) DEFAULT 'legacy'::character varying NOT NULL,
    actor_user_id uuid,
    actor_display_name character varying(160) DEFAULT 'Sistema'::character varying NOT NULL,
    publication_message character varying(500),
    review_counts jsonb DEFAULT '{"added": 0, "removed": 0, "modified": 0}'::jsonb NOT NULL,
    active_baseline_content_hash character(64),
    active_baseline_deployment_id uuid,
    resource_pack_build_id uuid,
    resource_pack_artifact_id uuid,
    exact_target character varying(32) NOT NULL,
    presentation_input_hash character(64) NOT NULL,
    flow_book_review jsonb,
    publication_scope character varying(64) DEFAULT 'all'::character varying NOT NULL,
    publication_state jsonb DEFAULT '{"slices": {}, "version": 1}'::jsonb NOT NULL,
    CONSTRAINT "CHK_acquired_deployments_active_baseline_hash" CHECK (((active_baseline_content_hash IS NULL) OR (active_baseline_content_hash ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT "CHK_acquired_deployments_actor_kind" CHECK ((actor_kind IN ('human', 'system', 'legacy'))),
    CONSTRAINT "CHK_acquired_deployments_exact_target" CHECK ((exact_target IN ('paper-1.21.4', 'paper-1.21.6', 'paper-1.21.7', 'paper-1.21.8', 'paper-1.21.10', 'paper-1.21.11', 'paper-26.1.2', 'paper-26.2', 'paper-26.3'))),
    CONSTRAINT "CHK_acquired_deployments_presentation_hash" CHECK ((presentation_input_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT "CHK_acquired_deployments_source_hash" CHECK ((source_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    hash character(64) NOT NULL,
    filename character varying(255) NOT NULL,
    content_type character varying(120) NOT NULL,
    size_bytes bigint NOT NULL,
    storage_key character varying(512) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_assets_size" CHECK ((size_bytes > 0))
);

CREATE TABLE public.authoring_scenarios (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    slug character varying(80) NOT NULL,
    title character varying(160) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.bedrock_pack_artifacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    exact_target character varying(32) NOT NULL,
    pack_sha256 character(64) NOT NULL,
    uuid uuid NOT NULL,
    version jsonb NOT NULL,
    size_bytes bigint NOT NULL,
    pack_object_key character varying(512) NOT NULL,
    pack_public_url character varying(2048) NOT NULL,
    mappings_sha256 character(64) NOT NULL,
    mappings_size_bytes bigint NOT NULL,
    mappings_object_key character varying(512) NOT NULL,
    mappings_public_url character varying(2048) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_bedrock_pack_artifacts_sizes" CHECK (((size_bytes > 0) AND (mappings_size_bytes > 0)))
);

CREATE TABLE public.composition_components (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    composition_id uuid NOT NULL,
    kind character varying(64) NOT NULL,
    key character varying(129) NOT NULL,
    label character varying(160) NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    body jsonb DEFAULT '{}'::jsonb NOT NULL,
    authoring_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    lock_version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT "CHK_composition_components_lock_version" CHECK ((lock_version > 0)),
    CONSTRAINT "CHK_composition_components_schema_version" CHECK ((schema_version > 0))
);

CREATE TABLE public.composition_item_refs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    composition_id uuid NOT NULL,
    definition_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.composition_scenario_refs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    composition_id uuid NOT NULL,
    scenario_version_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.content_definitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    content_key character varying(129) NOT NULL,
    kind character varying(64) NOT NULL,
    name character varying(160) NOT NULL,
    status character varying(16) DEFAULT 'draft'::character varying NOT NULL,
    latest_revision_number integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    body jsonb DEFAULT '{}'::jsonb NOT NULL,
    authoring_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    lock_version integer DEFAULT 1 NOT NULL,
    archived_at timestamp with time zone,
    origin_product_version_id uuid,
    origin_source_ref character varying(200),
    platform_item_version_id uuid,
    official_copy_lock character varying(16),
    CONSTRAINT "CHK_content_definitions_key" CHECK (((content_key)::text ~ '^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$'::text)),
    CONSTRAINT "CHK_content_definitions_lock_version" CHECK ((lock_version > 0)),
    CONSTRAINT "CHK_content_definitions_official_copy" CHECK (((platform_item_version_id IS NULL) = (official_copy_lock IS NULL))),
    CONSTRAINT "CHK_content_definitions_official_copy_lock_value" CHECK (((official_copy_lock IS NULL) OR ((official_copy_lock)::text = 'locked'::text))),
    CONSTRAINT "CHK_content_definitions_origin" CHECK (((origin_product_version_id IS NULL) = (origin_source_ref IS NULL))),
    CONSTRAINT "CHK_content_definitions_schema_version" CHECK ((schema_version > 0)),
    CONSTRAINT "CHK_content_definitions_status" CHECK ((status IN ('draft', 'published', 'archived'))),
    CONSTRAINT "CHK_item_definition_identity" CHECK ((((kind)::text <> 'item'::text) OR (((body ->> 'id'::text) IS NOT NULL) AND ((body ->> 'id'::text) = (content_key)::text))))
);

CREATE TABLE public.definitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    scenario_id uuid NOT NULL,
    kind character varying(64) NOT NULL,
    key character varying(120) NOT NULL,
    label character varying(160) NOT NULL,
    schema_version integer NOT NULL,
    body jsonb NOT NULL,
    asset_hash character(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.deployment_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    acquired_deployment_id uuid NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    last_error jsonb,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_deployment_deliveries_attempt_count" CHECK ((attempt_count >= 0)),
    CONSTRAINT "CHK_deployment_deliveries_status" CHECK ((status IN ('pending', 'superseded', 'delivering', 'staged', 'delivered', 'applied', 'failed')))
);

CREATE TABLE public.item_import_receipts (
    tenant_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    model_id character varying(512) NOT NULL,
    definition_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.item_key_reservations (
    tenant_id uuid NOT NULL,
    resource_key character varying(129) NOT NULL,
    definition_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.library_chapters (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    label character varying(160) NOT NULL,
    page_count integer NOT NULL,
    requirements jsonb NOT NULL,
    document jsonb NOT NULL,
    content_sha256 character(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_library_chapters_content_sha256" CHECK ((content_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT "CHK_library_chapters_document_size" CHECK ((octet_length((document)::text) <= 2097152)),
    CONSTRAINT "CHK_library_chapters_pages" CHECK (((page_count >= 1) AND (page_count <= 256))),
    CONSTRAINT "CHK_library_chapters_shape" CHECK (((jsonb_typeof(document) = 'object'::text) AND (jsonb_typeof(requirements) = 'array'::text)))
);

CREATE TABLE public.node_command_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    composition_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_hash character varying(64) NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.placements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    composition_id uuid,
    scenario_draft_id uuid,
    definition_id uuid,
    kind character varying(64) NOT NULL,
    key character varying(129) NOT NULL,
    label character varying(160) NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    body jsonb DEFAULT '{}'::jsonb NOT NULL,
    authoring_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    lock_version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT "CHK_placements_lock_version" CHECK ((lock_version > 0)),
    CONSTRAINT "CHK_placements_one_owner" CHECK ((((composition_id IS NOT NULL) AND (scenario_draft_id IS NULL)) OR ((composition_id IS NULL) AND (scenario_draft_id IS NOT NULL)))),
    CONSTRAINT "CHK_placements_schema_version" CHECK ((schema_version > 0))
);

CREATE TABLE public.preset_skins (
    key character varying(160) NOT NULL,
    label character varying(120) NOT NULL,
    description text,
    category character varying(80) NOT NULL,
    model character varying(16) NOT NULL,
    source_hash character(64) NOT NULL,
    source_storage_key character varying(512) NOT NULL,
    thumbnail_hash character(64) NOT NULL,
    thumbnail_storage_key character varying(512) NOT NULL,
    texture_value text NOT NULL,
    texture_signature text NOT NULL,
    renderer_version character varying(80) NOT NULL,
    available boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    subcategory character varying(80) NOT NULL,
    CONSTRAINT "CHK_preset_skins_key" CHECK (((key)::text ~ '^[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_./-]*$'::text)),
    CONSTRAINT "CHK_preset_skins_model" CHECK ((model IN ('classic', 'slim')))
);

CREATE TABLE public.resource_pack_artifacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    exact_target character varying(32) NOT NULL,
    artifact_sha256 character(64) NOT NULL,
    minecraft_sha1 character(40) NOT NULL,
    uuid uuid NOT NULL,
    size_bytes bigint NOT NULL,
    pack_format integer NOT NULL,
    protocol_min integer NOT NULL,
    protocol_max integer NOT NULL,
    object_key character varying(512) NOT NULL,
    public_url character varying(2048) NOT NULL,
    entries jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_resource_pack_artifacts_hashes" CHECK (((artifact_sha256 ~ '^[a-f0-9]{64}$'::text) AND (minecraft_sha1 ~ '^[a-f0-9]{40}$'::text))),
    CONSTRAINT "CHK_resource_pack_artifacts_protocol" CHECK (((protocol_min > 0) AND (protocol_max >= protocol_min))),
    CONSTRAINT "CHK_resource_pack_artifacts_size" CHECK (((size_bytes > 0) AND (size_bytes <= 134217728))),
    CONSTRAINT "CHK_resource_pack_artifacts_target" CHECK ((exact_target IN ('paper-1.21.4', 'paper-1.21.6', 'paper-1.21.7', 'paper-1.21.8', 'paper-1.21.10', 'paper-1.21.11', 'paper-26.1.2', 'paper-26.2', 'paper-26.3')))
);

CREATE TABLE public.resource_pack_builds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    build_identity character(64) NOT NULL,
    presentation_input_hash character(64) NOT NULL,
    exact_target character varying(32) NOT NULL,
    compiler_version character varying(64) NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 3 NOT NULL,
    failure_code character varying(96),
    diagnostics jsonb DEFAULT '[]'::jsonb NOT NULL,
    build_input jsonb NOT NULL,
    artifact_id uuid,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    max_artifact_bytes bigint,
    bedrock_artifact_id uuid,
    bedrock_outcome jsonb,
    CONSTRAINT "CHK_resource_pack_builds_attempts" CHECK (((attempt_count >= 0) AND ((max_attempts >= 1) AND (max_attempts <= 10)) AND (attempt_count <= max_attempts))),
    CONSTRAINT "CHK_resource_pack_builds_bedrock_artifact" CHECK (((bedrock_artifact_id IS NULL) OR ((status)::text = 'succeeded'::text))),
    CONSTRAINT "CHK_resource_pack_builds_completion" CHECK (((((status)::text = 'succeeded'::text) AND (artifact_id IS NOT NULL) AND (completed_at IS NOT NULL) AND (failure_code IS NULL)) OR (((status)::text = 'failed'::text) AND (artifact_id IS NULL) AND (completed_at IS NOT NULL) AND (failure_code IS NOT NULL)) OR (((status)::text = 'superseded'::text) AND (artifact_id IS NULL) AND (completed_at IS NOT NULL)) OR ((status IN ('pending', 'running')) AND (artifact_id IS NULL) AND (completed_at IS NULL) AND (failure_code IS NULL)))),
    CONSTRAINT "CHK_resource_pack_builds_identity" CHECK (((build_identity ~ '^[a-f0-9]{64}$'::text) AND (presentation_input_hash ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT "CHK_resource_pack_builds_max_artifact_bytes" CHECK (((max_artifact_bytes IS NULL) OR (max_artifact_bytes > 0))),
    CONSTRAINT "CHK_resource_pack_builds_status" CHECK ((status IN ('pending', 'running', 'succeeded', 'failed', 'superseded'))),
    CONSTRAINT "CHK_resource_pack_builds_target" CHECK ((exact_target IN ('paper-1.21.4', 'paper-1.21.6', 'paper-1.21.7', 'paper-1.21.8', 'paper-1.21.10', 'paper-1.21.11', 'paper-26.1.2', 'paper-26.2', 'paper-26.3')))
);

CREATE TABLE public.runtime_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    content_hash character(64) NOT NULL,
    format_version integer NOT NULL,
    canonical_json text NOT NULL,
    manifest jsonb NOT NULL,
    size_bytes bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_runtime_snapshots_content_hash" CHECK ((content_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT "CHK_runtime_snapshots_format_version" CHECK ((format_version > 0)),
    CONSTRAINT "CHK_runtime_snapshots_size_bytes" CHECK ((size_bytes >= 0))
);

CREATE TABLE public.scenario_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    scenario_id uuid NOT NULL,
    version character varying(32) NOT NULL,
    content_hash character(64) NOT NULL,
    size_bytes bigint NOT NULL,
    required_capabilities jsonb DEFAULT '[]'::jsonb NOT NULL,
    manifest jsonb DEFAULT '{}'::jsonb NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_scenario_versions_size" CHECK ((size_bytes >= 0))
);

CREATE TABLE public.server_compositions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    story_namespace uuid DEFAULT gen_random_uuid() NOT NULL
);
`;
