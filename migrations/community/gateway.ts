export const gateway = String.raw`
CREATE TABLE public.installation_enrollment_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    token_hash character(64) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_installation_enrollment_tokens_hash" CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.installation_proof_nonces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    installation_id uuid NOT NULL,
    nonce character varying(96) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.sealed_deployment_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    installation_id uuid NOT NULL,
    acquired_deployment_id uuid NOT NULL,
    runtime_snapshot_content_hash character(64) NOT NULL,
    asset_hash character(64) NOT NULL,
    media_type character varying(120) NOT NULL,
    logical_path character varying(512),
    asset_size_bytes bigint NOT NULL,
    sealed_envelope jsonb NOT NULL,
    sealed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_sealed_deployment_assets_asset_hash" CHECK ((asset_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT "CHK_sealed_deployment_assets_runtime_hash" CHECK ((runtime_snapshot_content_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.sealed_deployment_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    deployment_delivery_id uuid NOT NULL,
    acquired_deployment_id uuid NOT NULL,
    installation_id uuid,
    runtime_snapshot_content_hash character(64) NOT NULL,
    seal_status character varying(32) NOT NULL,
    seal_error jsonb,
    sealed_at timestamp with time zone,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    sealed_envelope jsonb,
    CONSTRAINT "CHK_sealed_deployment_deliveries_hash" CHECK ((runtime_snapshot_content_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT "CHK_sealed_deployment_deliveries_status" CHECK ((seal_status IN ('waiting_for_installation', 'pending_seal', 'ready', 'delivering', 'staged', 'applied', 'failed', 'superseded')))
);

CREATE TABLE public.server_installations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    proof_public_key_pem text NOT NULL,
    proof_key_fingerprint character(64) NOT NULL,
    wrapping_public_key_pem text NOT NULL,
    wrapping_key_fingerprint character(64) NOT NULL,
    certificate jsonb NOT NULL,
    superseded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    enrollment_request_id uuid,
    CONSTRAINT "CHK_server_installations_proof_fingerprint" CHECK ((proof_key_fingerprint ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT "CHK_server_installations_status" CHECK ((status IN ('active', 'superseded'))),
    CONSTRAINT "CHK_server_installations_wrapping_fingerprint" CHECK ((wrapping_key_fingerprint ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.server_online_days (
    server_id uuid NOT NULL,
    day date NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.server_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    disconnected_at timestamp with time zone,
    last_heartbeat_at timestamp with time zone,
    plugin_version character varying(64),
    minecraft_version character varying(32),
    server_brand character varying(64),
    remote_ip character varying(64),
    node_id character varying(64) NOT NULL,
    close_code integer,
    close_reason character varying(160),
    installation_id uuid,
    plugin_target character varying(96),
    runtime_capabilities jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT "CHK_server_sessions_order" CHECK (((disconnected_at IS NULL) OR (disconnected_at >= connected_at))),
    CONSTRAINT server_sessions_runtime_capabilities_check CHECK ((jsonb_typeof(runtime_capabilities) = 'array'::text))
);

ALTER TABLE ONLY public.server_online_days
    ADD CONSTRAINT "PK_server_online_days" PRIMARY KEY (server_id, day);

ALTER TABLE ONLY public.sealed_deployment_assets
    ADD CONSTRAINT "UQ_sealed_deployment_assets_context_hash" UNIQUE (tenant_id, server_id, installation_id, acquired_deployment_id, asset_hash);

ALTER TABLE ONLY public.sealed_deployment_deliveries
    ADD CONSTRAINT "UQ_sealed_deployment_deliveries_delivery_installation" UNIQUE (deployment_delivery_id, installation_id);

ALTER TABLE ONLY public.installation_enrollment_tokens
    ADD CONSTRAINT installation_enrollment_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.installation_proof_nonces
    ADD CONSTRAINT installation_proof_nonces_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sealed_deployment_assets
    ADD CONSTRAINT sealed_deployment_assets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sealed_deployment_deliveries
    ADD CONSTRAINT sealed_deployment_deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.server_installations
    ADD CONSTRAINT server_installations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.server_sessions
    ADD CONSTRAINT server_sessions_pkey PRIMARY KEY (id);

CREATE INDEX "IDX_installation_enrollment_tokens_server_created" ON public.installation_enrollment_tokens USING btree (server_id, created_at DESC);

CREATE INDEX "IDX_installation_enrollment_tokens_tenant" ON public.installation_enrollment_tokens USING btree (tenant_id);

CREATE INDEX "IDX_installation_proof_nonces_expires" ON public.installation_proof_nonces USING btree (expires_at);

CREATE INDEX "IDX_installation_proof_nonces_tenant" ON public.installation_proof_nonces USING btree (tenant_id);

CREATE INDEX "IDX_sealed_deployment_assets_installation" ON public.sealed_deployment_assets USING btree (installation_id);

CREATE INDEX "IDX_sealed_deployment_assets_server" ON public.sealed_deployment_assets USING btree (server_id);

CREATE INDEX "IDX_sealed_deployment_assets_tenant" ON public.sealed_deployment_assets USING btree (tenant_id);

CREATE INDEX "IDX_sealed_deployment_deliveries_installation" ON public.sealed_deployment_deliveries USING btree (installation_id);

CREATE INDEX "IDX_sealed_deployment_deliveries_server" ON public.sealed_deployment_deliveries USING btree (server_id);

CREATE INDEX "IDX_sealed_deployment_deliveries_tenant" ON public.sealed_deployment_deliveries USING btree (tenant_id);

CREATE INDEX "IDX_server_installations_proof_fingerprint" ON public.server_installations USING btree (proof_key_fingerprint);

CREATE INDEX "IDX_server_installations_server" ON public.server_installations USING btree (server_id);

CREATE INDEX "IDX_server_installations_tenant" ON public.server_installations USING btree (tenant_id);

CREATE INDEX "IDX_server_online_days_tenant_day" ON public.server_online_days USING btree (tenant_id, day);

CREATE INDEX "IDX_server_sessions_installation" ON public.server_sessions USING btree (installation_id);

CREATE INDEX "IDX_server_sessions_server_connected" ON public.server_sessions USING btree (server_id, connected_at DESC);

CREATE INDEX "IDX_server_sessions_tenant" ON public.server_sessions USING btree (tenant_id);

CREATE UNIQUE INDEX "UQ_installation_enrollment_tokens_hash" ON public.installation_enrollment_tokens USING btree (token_hash);

CREATE UNIQUE INDEX "UQ_installation_proof_nonces_installation_nonce" ON public.installation_proof_nonces USING btree (installation_id, nonce);

CREATE UNIQUE INDEX "UQ_sealed_deployment_deliveries_delivery_waiting" ON public.sealed_deployment_deliveries USING btree (deployment_delivery_id) WHERE (installation_id IS NULL);

CREATE UNIQUE INDEX "UQ_server_installations_enrollment_request_id" ON public.server_installations USING btree (enrollment_request_id) WHERE (enrollment_request_id IS NOT NULL);

CREATE UNIQUE INDEX "UQ_server_installations_one_active_per_server" ON public.server_installations USING btree (tenant_id, server_id) WHERE ((status)::text = 'active'::text);

CREATE UNIQUE INDEX "UQ_server_installations_tenant_id_pair" ON public.server_installations USING btree (tenant_id, id);

CREATE UNIQUE INDEX "UQ_server_sessions_current" ON public.server_sessions USING btree (server_id) WHERE (disconnected_at IS NULL);

CREATE UNIQUE INDEX "UQ_server_sessions_tenant_identity" ON public.server_sessions USING btree (tenant_id, id);
`;
