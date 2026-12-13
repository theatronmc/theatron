export const core = String.raw`
CREATE TABLE public.bedrock_provider_sets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lane character varying(96) NOT NULL,
    seq integer NOT NULL,
    state character varying(16) DEFAULT 'candidate'::character varying NOT NULL,
    geyser_artifact_id uuid NOT NULL,
    floodgate_artifact_id uuid NOT NULL,
    adapter character varying(16),
    viaversion_artifact_id uuid,
    viabackwards_artifact_id uuid,
    geyser_java_version character varying(32) NOT NULL,
    bedrock_versions jsonb NOT NULL,
    bedrock_protocol integer NOT NULL,
    via_block_versions jsonb,
    held_reason text,
    promotion_rule character varying(16),
    promoted_at timestamp with time zone,
    blocked_reason text,
    pinned boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_bedrock_provider_sets_adapter" CHECK (((adapter IS NULL) OR (adapter IN ('viaversion', 'viabackwards')))),
    CONSTRAINT "CHK_bedrock_provider_sets_certified_members" CHECK (((held_reason IS NOT NULL) OR (adapter IS NULL) OR (((adapter)::text = 'viaversion'::text) AND (viaversion_artifact_id IS NOT NULL)) OR (((adapter)::text = 'viabackwards'::text) AND (viaversion_artifact_id IS NOT NULL) AND (viabackwards_artifact_id IS NOT NULL)))),
    CONSTRAINT "CHK_bedrock_provider_sets_held" CHECK (((held_reason IS NULL) OR ((state)::text <> 'certified'::text))),
    CONSTRAINT "CHK_bedrock_provider_sets_promoted" CHECK ((((state)::text <> 'certified'::text) OR ((promoted_at IS NOT NULL) AND (promotion_rule IS NOT NULL)))),
    CONSTRAINT "CHK_bedrock_provider_sets_rule" CHECK (((promotion_rule IS NULL) OR (promotion_rule IN ('fast-lane', 'slow-lane', 'rollback', 'admin')))),
    CONSTRAINT "CHK_bedrock_provider_sets_state" CHECK ((state IN ('candidate', 'certified', 'blocked', 'superseded'))),
    CONSTRAINT "CHK_bedrock_provider_sets_via_members" CHECK ((((adapter IS NULL) AND (viaversion_artifact_id IS NULL) AND (viabackwards_artifact_id IS NULL)) OR (((adapter)::text = 'viaversion'::text) AND (viabackwards_artifact_id IS NULL)) OR ((adapter)::text = 'viabackwards'::text)))
);

CREATE TABLE public.bedrock_set_observations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    server_id uuid NOT NULL,
    set_id uuid NOT NULL,
    outcome character varying(16) NOT NULL,
    healthy_on_previous boolean NOT NULL,
    reported_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_bedrock_set_observations_outcome" CHECK ((outcome IN ('healthy', 'failed')))
);

CREATE TABLE public.bedrock_upstream_artifacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project character varying(16) NOT NULL,
    upstream_version character varying(64) NOT NULL,
    upstream_build character varying(64) NOT NULL,
    upstream_url text NOT NULL,
    upstream_sha256 character varying(64) NOT NULL,
    upstream_published_at timestamp with time zone NOT NULL,
    size_bytes bigint NOT NULL,
    mirror_key character varying(512),
    parseable boolean NOT NULL,
    parse_error text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_bedrock_upstream_artifacts_mirror" CHECK ((((project IN ('viaversion', 'viabackwards')) AND (mirror_key IS NULL)) OR ((project IN ('geyser', 'floodgate')) AND ((mirror_key IS NOT NULL) OR (NOT parseable))))),
    CONSTRAINT "CHK_bedrock_upstream_artifacts_project" CHECK ((project IN ('geyser', 'floodgate', 'viaversion', 'viabackwards'))),
    CONSTRAINT "CHK_bedrock_upstream_artifacts_sha256" CHECK (((upstream_sha256)::text ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.plugin_release_targets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    release_id uuid NOT NULL,
    target character varying(96) NOT NULL,
    minecraft_version character varying(32) NOT NULL,
    required_java_version integer NOT NULL,
    paper_api_coordinate character varying(255) NOT NULL,
    paper_build character varying(64) NOT NULL,
    paper_server_sha256 character varying(64) NOT NULL,
    source_commit character varying(64) NOT NULL,
    jvm_source_sha256 character varying(64) NOT NULL,
    kernel_key character varying(512) NOT NULL,
    kernel_sha256 character varying(64) NOT NULL,
    kernel_size bigint NOT NULL,
    certification_manifest_key character varying(512),
    certification_manifest_sha256 character varying(64),
    certification_kind character varying(32) NOT NULL,
    certified_at timestamp with time zone,
    artifacts jsonb DEFAULT '[]'::jsonb NOT NULL,
    withdrawn_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    certification_gates jsonb DEFAULT '{}'::jsonb NOT NULL,
    pack_contributions jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT "CHK_plugin_release_targets_pack_contributions_array" CHECK ((jsonb_typeof(pack_contributions) = 'array'::text))
);

CREATE TABLE public.plugin_releases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version character varying(64) NOT NULL,
    channel character varying(16) NOT NULL,
    min_protocol integer NOT NULL,
    max_protocol integer NOT NULL,
    changelog text,
    featured boolean DEFAULT false NOT NULL,
    mandatory boolean DEFAULT false NOT NULL,
    released_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.server_tools (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    tool_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.servers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    minecraft_version character varying(32),
    type character varying(16) DEFAULT 'PRIVATE'::character varying NOT NULL,
    ai_engine_url character varying(255),
    license_key character varying(128),
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone,
    plugin_version character varying(64),
    server_brand character varying(64),
    difficulty character varying(16),
    default_game_mode character varying(16),
    game_rules jsonb,
    rules_published jsonb,
    deleted_at timestamp with time zone,
    declared_minecraft_version character varying(32),
    operational_settings jsonb,
    content_capabilities jsonb,
    npc_capabilities jsonb,
    plugin_target character varying(96),
    creation_request_id uuid,
    creation_payload_hash character varying(64),
    bedrock_support boolean DEFAULT false NOT NULL,
    bedrock_relay_port integer,
    first_linked_at timestamp with time zone,
    last_enrollment_failure character varying(16),
    last_enrollment_failure_at timestamp with time zone,
    extension_runtime_abi integer,
    CONSTRAINT "CHK_servers_bedrock_relay_port" CHECK (((bedrock_relay_port >= 1) AND (bedrock_relay_port <= 65535))),
    CONSTRAINT "CHK_servers_creation_receipt" CHECK ((((creation_request_id IS NULL) AND (creation_payload_hash IS NULL)) OR ((creation_request_id IS NOT NULL) AND (creation_payload_hash IS NOT NULL) AND ((creation_payload_hash)::text ~ '^[a-f0-9]{64}$'::text)))),
    CONSTRAINT "CHK_servers_last_enrollment_failure" CHECK ((last_enrollment_failure IN ('expired', 'revoked', 'used')))
);

CREATE TABLE public.tools (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tool_key character varying(120) NOT NULL,
    description character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.bedrock_provider_sets
    ADD CONSTRAINT "PK_bedrock_provider_sets" PRIMARY KEY (id);

ALTER TABLE ONLY public.bedrock_set_observations
    ADD CONSTRAINT "PK_bedrock_set_observations" PRIMARY KEY (id);

ALTER TABLE ONLY public.bedrock_upstream_artifacts
    ADD CONSTRAINT "PK_bedrock_upstream_artifacts" PRIMARY KEY (id);

ALTER TABLE ONLY public.bedrock_provider_sets
    ADD CONSTRAINT "UQ_bedrock_provider_sets_lane_seq" UNIQUE (lane, seq);

ALTER TABLE ONLY public.bedrock_set_observations
    ADD CONSTRAINT "UQ_bedrock_set_observations_server_set" UNIQUE (server_id, set_id);

ALTER TABLE ONLY public.bedrock_upstream_artifacts
    ADD CONSTRAINT "UQ_bedrock_upstream_artifacts_build" UNIQUE (project, upstream_build);

ALTER TABLE ONLY public.servers
    ADD CONSTRAINT "UQ_servers_tenant_id_pair" UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.plugin_release_targets
    ADD CONSTRAINT plugin_release_targets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plugin_releases
    ADD CONSTRAINT plugin_releases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.server_tools
    ADD CONSTRAINT server_tools_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.servers
    ADD CONSTRAINT servers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tools
    ADD CONSTRAINT tools_pkey PRIMARY KEY (id);

CREATE INDEX "IDX_bedrock_set_observations_set" ON public.bedrock_set_observations USING btree (set_id);

CREATE INDEX "IDX_plugin_release_targets_minecraft_live" ON public.plugin_release_targets USING btree (minecraft_version, withdrawn_at);

CREATE INDEX "IDX_plugin_releases_channel_released" ON public.plugin_releases USING btree (channel, released_at);

CREATE INDEX "IDX_server_tools_tenant" ON public.server_tools USING btree (tenant_id);

CREATE INDEX "IDX_servers_retained_created_at" ON public.servers USING btree (created_at) WHERE (deleted_at IS NULL);

CREATE INDEX "IDX_servers_tenant" ON public.servers USING btree (tenant_id);

CREATE UNIQUE INDEX "UQ_bedrock_provider_sets_certified" ON public.bedrock_provider_sets USING btree (lane) WHERE ((state)::text = 'certified'::text);

CREATE UNIQUE INDEX "UQ_bedrock_provider_sets_members" ON public.bedrock_provider_sets USING btree (lane, geyser_artifact_id, floodgate_artifact_id, COALESCE(adapter, ''::character varying), COALESCE(viaversion_artifact_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(viabackwards_artifact_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE UNIQUE INDEX "UQ_bedrock_provider_sets_pinned" ON public.bedrock_provider_sets USING btree (lane) WHERE pinned;

CREATE UNIQUE INDEX "UQ_plugin_release_targets_release_minecraft" ON public.plugin_release_targets USING btree (release_id, minecraft_version);

CREATE UNIQUE INDEX "UQ_plugin_release_targets_release_target" ON public.plugin_release_targets USING btree (release_id, target);

CREATE UNIQUE INDEX "UQ_plugin_releases_version_channel" ON public.plugin_releases USING btree (version, channel);

CREATE UNIQUE INDEX "UQ_server_tools_server_tool" ON public.server_tools USING btree (server_id, tool_id);

CREATE UNIQUE INDEX "UQ_servers_bedrock_relay_port" ON public.servers USING btree (bedrock_relay_port) WHERE ((bedrock_relay_port IS NOT NULL) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX "UQ_servers_license_key" ON public.servers USING btree (license_key) WHERE (license_key IS NOT NULL);

CREATE UNIQUE INDEX "UQ_servers_tenant_creation_request" ON public.servers USING btree (tenant_id, creation_request_id) WHERE (creation_request_id IS NOT NULL);

CREATE UNIQUE INDEX "UQ_tools_key" ON public.tools USING btree (tool_key);
`;
