export const identity = String.raw`
CREATE TABLE public.refresh_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash character varying(64) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    replaced_by_token_id uuid,
    last_used_at timestamp with time zone,
    ip character varying(64),
    user_agent character varying(512),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying NOT NULL,
    name character varying NOT NULL,
    password_hash character varying,
    role character varying DEFAULT 'MEMBER'::character varying NOT NULL,
    verified boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    must_set_password boolean DEFAULT false NOT NULL,
    password_changed_at timestamp with time zone DEFAULT now() NOT NULL,
    failed_login_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    avatar_url character varying(1024),
    locale character varying(8) DEFAULT 'en'::character varying NOT NULL,
    locale_set_at timestamp with time zone,
    product_events_opt_out boolean DEFAULT false NOT NULL,
    CONSTRAINT "CHK_users_locale" CHECK ((locale IN ('en', 'it')))
);

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT refresh_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX "IDX_refresh_tokens_token_hash" ON public.refresh_tokens USING btree (token_hash);

CREATE INDEX "IDX_refresh_tokens_user_id" ON public.refresh_tokens USING btree (user_id);

CREATE UNIQUE INDEX "IDX_users_email" ON public.users USING btree (email);
`;
