export const extension = String.raw`
CREATE TABLE public.extension_releases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    extension_id character varying(128) NOT NULL,
    version character varying(64) NOT NULL,
    target character varying(32) NOT NULL,
    title character varying(120) NOT NULL,
    description character varying(2000) NOT NULL,
    visibility character varying(16) NOT NULL,
    manifest jsonb NOT NULL,
    release_envelope jsonb NOT NULL,
    artifact_sha256 character varying(64) NOT NULL,
    artifact_size integer NOT NULL,
    artifact_key character varying(128) NOT NULL,
    admitted_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    withdrawn_at timestamp with time zone,
    runtime_abi integer NOT NULL,
    CONSTRAINT extension_releases_artifact_sha256_check CHECK (((artifact_sha256)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT extension_releases_artifact_size_check CHECK (((artifact_size >= 1) AND (artifact_size <= 33554432))),
    CONSTRAINT extension_releases_check CHECK (((artifact_key)::text = (('extensions/artifacts/'::text || (artifact_sha256)::text) || '.jar'::text))),
    CONSTRAINT extension_releases_check1 CHECK (((((manifest ->> 'id'::text) = (extension_id)::text) AND ((manifest ->> 'version'::text) = (version)::text)) IS TRUE)),
    CONSTRAINT extension_releases_check2 CHECK (((((release_envelope ->> 'artifactSha256'::text) = (artifact_sha256)::text) AND ((release_envelope ->> 'target'::text) = (target)::text)) IS TRUE)),
    CONSTRAINT extension_releases_title_check CHECK ((length(TRIM(BOTH FROM title)) > 0)),
    CONSTRAINT extension_releases_visibility_check CHECK ((visibility IN ('public', 'private')))
);

CREATE TABLE public.server_extension_desired (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    generation integer NOT NULL,
    lock_digest character varying(64) NOT NULL,
    dependency_lock jsonb NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamp with time zone NOT NULL,
    CONSTRAINT server_extension_desired_dependency_lock_check CHECK ((jsonb_typeof(dependency_lock) = 'object'::text)),
    CONSTRAINT server_extension_desired_dependency_lock_check1 CHECK ((((dependency_lock ->> 'protocol'::text) = '1'::text) IS TRUE)),
    CONSTRAINT server_extension_desired_dependency_lock_check2 CHECK (((jsonb_typeof((dependency_lock -> 'releases'::text)) = 'array'::text) AND (jsonb_array_length((dependency_lock -> 'releases'::text)) <= 128))),
    CONSTRAINT server_extension_desired_generation_check CHECK ((generation > 0)),
    CONSTRAINT server_extension_desired_lock_digest_check CHECK (((lock_digest)::text ~ '^[a-f0-9]{64}$'::text))
);

CREATE TABLE public.server_extension_observed (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    installation_id uuid NOT NULL,
    session_id uuid NOT NULL,
    sequence integer NOT NULL,
    report_digest character varying(64) NOT NULL,
    report jsonb NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    CONSTRAINT server_extension_observed_check CHECK (((((report ->> 'sessionId'::text) = (session_id)::text) AND (((report ->> 'sequence'::text))::integer = sequence)) IS TRUE)),
    CONSTRAINT server_extension_observed_report_digest_check CHECK (((report_digest)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT server_extension_observed_sequence_check CHECK ((sequence > 0))
);

CREATE TABLE public.server_local_extensions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    extension_id character varying(128) NOT NULL,
    version character varying(20),
    manifest jsonb,
    manifest_sha256 character(64),
    artifact_sha256 character(64),
    state character varying(16) NOT NULL,
    reason character varying(32),
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    reported_at timestamp with time zone NOT NULL,
    CONSTRAINT "CHK_server_local_extensions_digests" CHECK ((((manifest_sha256 IS NULL) OR (manifest_sha256 ~ '^[a-f0-9]{64}$'::text)) AND ((artifact_sha256 IS NULL) OR (artifact_sha256 ~ '^[a-f0-9]{64}$'::text)))),
    CONSTRAINT "CHK_server_local_extensions_loaded" CHECK (((state NOT IN ('active', 'blocked')) OR ((version IS NOT NULL) AND (manifest IS NOT NULL) AND (manifest_sha256 IS NOT NULL) AND (artifact_sha256 IS NOT NULL)))),
    CONSTRAINT "CHK_server_local_extensions_state" CHECK ((state IN ('active', 'blocked', 'refused', 'missing')))
);

ALTER TABLE ONLY public.server_local_extensions
    ADD CONSTRAINT "PK_server_local_extensions" PRIMARY KEY (id);

ALTER TABLE ONLY public.extension_releases
    ADD CONSTRAINT "UQ_extension_release_identity" UNIQUE (extension_id, version, target);

ALTER TABLE ONLY public.server_extension_desired
    ADD CONSTRAINT "UQ_server_extension_desired" UNIQUE (tenant_id, server_id);

ALTER TABLE ONLY public.server_extension_observed
    ADD CONSTRAINT "UQ_server_extension_observed" UNIQUE (tenant_id, server_id);

ALTER TABLE ONLY public.server_local_extensions
    ADD CONSTRAINT "UQ_server_local_extensions_identity" UNIQUE (tenant_id, server_id, extension_id);

ALTER TABLE ONLY public.extension_releases
    ADD CONSTRAINT extension_releases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.server_extension_desired
    ADD CONSTRAINT server_extension_desired_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.server_extension_observed
    ADD CONSTRAINT server_extension_observed_pkey PRIMARY KEY (id);

CREATE TRIGGER extension_release_immutable BEFORE DELETE OR UPDATE ON public.extension_releases FOR EACH ROW EXECUTE FUNCTION public.guard_extension_release_immutable();
`;
