export const permissions = String.raw`
CREATE TABLE public.permission_bindings (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    subject_kind character varying(16) NOT NULL,
    subject_id character varying(80) NOT NULL,
    provider_key character varying(128) NOT NULL,
    ownership character varying(16) DEFAULT 'observed'::character varying NOT NULL,
    expected_revision character varying(128),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.permission_catalog_syncs (
    sync_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    request_id uuid NOT NULL,
    revision character varying(64) NOT NULL,
    total_items integer NOT NULL,
    next_page_index integer DEFAULT 0 NOT NULL,
    items jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_permission_catalog_syncs_page" CHECK ((next_page_index >= 0)),
    CONSTRAINT "CHK_permission_catalog_syncs_total" CHECK (((total_items >= 0) AND (total_items <= 50000)))
);

CREATE TABLE public.permission_operations (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    kind character varying(16) NOT NULL,
    status character varying(16) DEFAULT 'waiting'::character varying NOT NULL,
    actor_user_id uuid,
    cursor character varying(128),
    processed integer DEFAULT 0 NOT NULL,
    total integer,
    fingerprint character varying(64),
    error character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.server_permission_players (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    minecraft_uuid uuid NOT NULL,
    last_known_username character varying(32),
    snapshot jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.server_permission_states (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    provider_state character varying(32) DEFAULT 'absent'::character varying NOT NULL,
    provider_version character varying(64),
    api_version character varying(32),
    required_api_version character varying(32) DEFAULT '5.5'::character varying NOT NULL,
    reason character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    draft jsonb DEFAULT '{"roles": [], "tracks": [], "defaultRoleId": null}'::jsonb NOT NULL,
    lock_version integer DEFAULT 0 NOT NULL,
    source_hash character varying(64),
    provider_fingerprint character varying(128),
    baseline jsonb,
    active_deployment_id uuid,
    repair_required boolean DEFAULT false NOT NULL,
    import_decision character varying(16) DEFAULT 'unanswered'::character varying NOT NULL,
    conflicts jsonb DEFAULT '[]'::jsonb NOT NULL,
    catalog jsonb DEFAULT '[]'::jsonb NOT NULL,
    retirements jsonb DEFAULT '[]'::jsonb NOT NULL,
    observed_provider_fingerprint character varying(128),
    observed_provider_deployment_id character varying(128),
    catalog_revision character varying(64)
);

ALTER TABLE ONLY public.permission_bindings
    ADD CONSTRAINT "PK_permission_bindings" PRIMARY KEY (id);

ALTER TABLE ONLY public.permission_catalog_syncs
    ADD CONSTRAINT "PK_permission_catalog_syncs" PRIMARY KEY (sync_id);

ALTER TABLE ONLY public.permission_operations
    ADD CONSTRAINT "PK_permission_operations" PRIMARY KEY (id);

ALTER TABLE ONLY public.server_permission_players
    ADD CONSTRAINT "PK_server_permission_players" PRIMARY KEY (id);

ALTER TABLE ONLY public.server_permission_states
    ADD CONSTRAINT "PK_server_permission_states" PRIMARY KEY (id);

ALTER TABLE ONLY public.permission_bindings
    ADD CONSTRAINT "UQ_permission_bindings_provider" UNIQUE (server_id, subject_kind, provider_key);

ALTER TABLE ONLY public.permission_bindings
    ADD CONSTRAINT "UQ_permission_bindings_subject" UNIQUE (server_id, subject_kind, subject_id);

ALTER TABLE ONLY public.server_permission_players
    ADD CONSTRAINT "UQ_server_permission_players_identity" UNIQUE (server_id, minecraft_uuid);

ALTER TABLE ONLY public.server_permission_states
    ADD CONSTRAINT "UQ_server_permission_states_server" UNIQUE (server_id);

CREATE INDEX "IDX_permission_bindings_tenant" ON public.permission_bindings USING btree (tenant_id);

CREATE INDEX "IDX_permission_catalog_syncs_tenant" ON public.permission_catalog_syncs USING btree (tenant_id);

CREATE INDEX "IDX_permission_operations_server" ON public.permission_operations USING btree (server_id);

CREATE INDEX "IDX_permission_operations_tenant" ON public.permission_operations USING btree (tenant_id);

CREATE INDEX "IDX_server_permission_players_tenant" ON public.server_permission_players USING btree (tenant_id);

CREATE INDEX "IDX_server_permission_states_tenant" ON public.server_permission_states USING btree (tenant_id);

CREATE UNIQUE INDEX "UQ_permission_catalog_syncs_server" ON public.permission_catalog_syncs USING btree (server_id);

CREATE UNIQUE INDEX "UQ_permission_operations_active" ON public.permission_operations USING btree (server_id) WHERE (status IN ('waiting', 'players'));
`;
