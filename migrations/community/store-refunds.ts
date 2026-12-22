import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The products whose every purchase the store reported refunded or withdrawn from, per workspace.
 * The engine keeps what the store last said, so a refund still holds with the store unreachable or
 * the workspace disconnected: such a product is never installed or updated again, and a copy
 * already installed stays. A later purchase of it that stands removes the row.
 */
export class CommunityStoreRefunds1797400000000 implements MigrationInterface {
  readonly name = "CommunityStoreRefunds1797400000000";

  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE public.store_refunds (
        tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
        product_id text NOT NULL CHECK (char_length(product_id) BETWEEN 1 AND 128),
        refunded_at timestamptz NOT NULL,
        PRIMARY KEY (tenant_id, product_id)
      );
    `);
  }

  async down(): Promise<never> {
    throw new Error("Restore the pre-upgrade Community backup to roll back store refunds.");
  }
}
