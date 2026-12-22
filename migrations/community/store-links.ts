import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * One link per workspace to the store it buys from. `secret` is AES-256-GCM under a key the
 * database does not hold: the PKCE verifier while the link waits for approval, the store's
 * credential once linked. Neither is ever stored in the clear.
 */
export class CommunityStoreLinks1797200000000 implements MigrationInterface {
  readonly name = "CommunityStoreLinks1797200000000";

  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE public.store_links (
        tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
        link_id text NOT NULL CHECK (char_length(link_id) BETWEEN 1 AND 128),
        state text NOT NULL CHECK (state IN ('pending', 'linked')),
        secret_iv bytea NOT NULL CHECK (octet_length(secret_iv) = 12),
        secret bytea NOT NULL,
        approve_url text,
        expires_at timestamptz,
        workspace_id text,
        workspace_name text,
        linked_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (
          (state = 'pending' AND approve_url IS NOT NULL AND expires_at IS NOT NULL AND workspace_id IS NULL)
          OR (state = 'linked' AND workspace_id IS NOT NULL AND workspace_name IS NOT NULL AND linked_at IS NOT NULL)
        )
      );
    `);
  }

  async down(): Promise<never> {
    throw new Error("Restore the pre-upgrade Community backup to roll back store links.");
  }
}
