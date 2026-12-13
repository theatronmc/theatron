export const tenancy = String.raw`
CREATE TABLE public.tenant_memberships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    role character varying DEFAULT 'MEMBER'::character varying NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying NOT NULL,
    slug character varying NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    server_file_changes_enabled boolean DEFAULT false NOT NULL,
    time_zone character varying DEFAULT 'Europe/Rome'::character varying NOT NULL,
    time_zone_changed_at timestamp with time zone
);

ALTER TABLE ONLY public.tenant_memberships
    ADD CONSTRAINT "UQ_tenant_memberships" UNIQUE (user_id, tenant_id);

ALTER TABLE ONLY public.tenant_memberships
    ADD CONSTRAINT tenant_memberships_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);

CREATE INDEX "IDX_tenant_memberships_tenant" ON public.tenant_memberships USING btree (tenant_id);

CREATE INDEX "IDX_tenants_created_at" ON public.tenants USING btree (created_at);

CREATE UNIQUE INDEX "IDX_tenants_slug" ON public.tenants USING btree (slug);
`;
