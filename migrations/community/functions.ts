export const functions = String.raw`
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

CREATE FUNCTION public.enforce_item_key_reservation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.kind='item' AND NOT EXISTS (SELECT 1 FROM item_key_reservations
          WHERE tenant_id=NEW.tenant_id AND resource_key=NEW.content_key AND definition_id=NEW.id) THEN
          RAISE EXCEPTION 'Item definition must own its permanent Resource Key reservation' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.guard_extension_release_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Withdraw an admitted release instead of deleting it'; END IF;
        IF (to_jsonb(NEW) - 'withdrawn_at') IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at')
          OR (OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at)
          THEN RAISE EXCEPTION 'Admitted extension releases are immutable'; END IF;
        RETURN NEW;
      END $$;

CREATE FUNCTION public.intents_ledger_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION
            'Table % is an append-only intent audit ledger; DELETE is not permitted (ADR-0011).',
            TG_TABLE_NAME
            USING ERRCODE = '23514',
                  HINT = 'An intent row is never removed. Its outcome settles in place via status/result/settled_at.';
        END IF;
        -- UPDATE. The DECISION fields are frozen; only the OUTCOME may change.
        IF NEW.tenant_id     IS DISTINCT FROM OLD.tenant_id
           OR NEW.server_id     IS DISTINCT FROM OLD.server_id
           OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
           OR NEW.type          IS DISTINCT FROM OLD.type
           OR NEW.target_uuid   IS DISTINCT FROM OLD.target_uuid
           OR NEW.params        IS DISTINCT FROM OLD.params
           OR NEW.created_at    IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION
            'Table % is an append-only intent audit ledger; its decision fields are immutable (ADR-0011).',
            TG_TABLE_NAME
            USING ERRCODE = '23514',
                  HINT = 'Only status, result and settled_at may change — that is how an intent settles.';
        END IF;
        RETURN NEW;
      END;
      $$;

CREATE FUNCTION public.refuse_acquired_deployment_review_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.actor_kind IS DISTINCT FROM OLD.actor_kind
          OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
          OR NEW.actor_display_name IS DISTINCT FROM OLD.actor_display_name
          OR NEW.publication_message IS DISTINCT FROM OLD.publication_message
          OR NEW.review_counts IS DISTINCT FROM OLD.review_counts
          OR NEW.active_baseline_content_hash IS DISTINCT FROM OLD.active_baseline_content_hash
          OR NEW.active_baseline_deployment_id IS DISTINCT FROM OLD.active_baseline_deployment_id
        THEN
          RAISE EXCEPTION 'AcquiredDeployment review attribution is immutable';
        END IF;
        RETURN NEW;
      END;
      $$;

CREATE FUNCTION public.refuse_runtime_snapshot_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        RAISE EXCEPTION 'RuntimeSnapshot rows are immutable';
      END;
      $$;

CREATE FUNCTION public.refuse_scenario_version_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        RAISE EXCEPTION 'ScenarioVersion rows are immutable';
      END;
      $$;

CREATE FUNCTION public.theatron_semver_key(value text) RETURNS text[]
    LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
    AS $_$
      DECLARE
        matched text[];
        prerelease text;
        identifier text;
        result text[];
      BEGIN
        matched := regexp_match(value, '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)(?:-((?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:[.](?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:[+]([0-9A-Za-z-]+(?:[.][0-9A-Za-z-]+)*))?$');
        IF matched IS NULL THEN
          RETURN NULL;
        END IF;
        result := ARRAY[
          lpad(length(matched[1])::text, 3, '0') || matched[1],
          lpad(length(matched[2])::text, 3, '0') || matched[2],
          lpad(length(matched[3])::text, 3, '0') || matched[3]
        ];
        prerelease := matched[4];
        IF prerelease IS NULL THEN
          RETURN result || ARRAY['2'];
        END IF;
        result := result || ARRAY['0'];
        FOREACH identifier IN ARRAY string_to_array(prerelease, '.') LOOP
          IF identifier ~ '^[0-9]+$' THEN
            result := result || ARRAY['0' || lpad(length(identifier)::text, 3, '0') || identifier];
          ELSE
            result := result || ARRAY['1' || identifier];
          END IF;
        END LOOP;
        RETURN result;
      END;
      $_$;
`;
