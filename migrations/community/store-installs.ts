import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What a workspace installed from its store. `store_item_versions` holds each item version a copy
 * is pinned to (the official copy's body, slug, number and Bedrock coverage), so an installed copy
 * keeps its lock and badge with the store unreachable. `store_installs` is the receipt of each
 * product version: installed (with the order, the manifest's digest and the copy), or why the last
 * attempt installed nothing. An installed receipt is never overwritten by a later failure.
 */
export class CommunityStoreInstalls1797300000000 implements MigrationInterface {
  readonly name = "CommunityStoreInstalls1797300000000";

  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE public.store_item_versions (
        tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
        version_id uuid NOT NULL,
        slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_]{0,95}$'),
        version integer NOT NULL CHECK (version >= 1),
        body jsonb NOT NULL,
        bedrock_coverage jsonb,
        PRIMARY KEY (tenant_id, version_id)
      );
      CREATE TABLE public.store_installs (
        tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
        product_id text NOT NULL CHECK (char_length(product_id) BETWEEN 1 AND 128),
        version integer NOT NULL CHECK (version >= 1),
        state text NOT NULL CHECK (state IN ('installed', 'failed')),
        entitlement_id text NOT NULL CHECK (char_length(entitlement_id) BETWEEN 1 AND 128),
        order_id text NOT NULL CHECK (char_length(order_id) BETWEEN 1 AND 128),
        manifest_digest text CHECK (manifest_digest ~ '^[0-9a-f]{64}$'),
        content_definition_id uuid,
        reason text CHECK (char_length(reason) BETWEEN 1 AND 64),
        at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, product_id, version),
        CHECK (
          (state = 'installed' AND manifest_digest IS NOT NULL AND content_definition_id IS NOT NULL AND reason IS NULL)
          OR (state = 'failed' AND reason IS NOT NULL AND content_definition_id IS NULL)
        )
      );
    `);
  }

  async down(): Promise<never> {
    throw new Error("Restore the pre-upgrade Community backup to roll back store installs.");
  }
}
