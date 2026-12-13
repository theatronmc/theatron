export const intent = String.raw`
CREATE TABLE public.intents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    server_id uuid NOT NULL,
    actor_user_id uuid NOT NULL,
    type character varying(64) NOT NULL,
    target_uuid character varying(64),
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(16) NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    settled_at timestamp with time zone
);

ALTER TABLE ONLY public.intents
    ADD CONSTRAINT intents_pkey PRIMARY KEY (id);

CREATE INDEX "IDX_intents_dispatched" ON public.intents USING btree (server_id) WHERE ((status)::text = 'dispatched'::text);

CREATE INDEX "IDX_intents_server_created" ON public.intents USING btree (server_id, created_at DESC);

CREATE INDEX "IDX_intents_tenant" ON public.intents USING btree (tenant_id);

CREATE TRIGGER trg_intents_append_only BEFORE DELETE OR UPDATE ON public.intents FOR EACH ROW EXECUTE FUNCTION public.intents_ledger_append_only();
`;
