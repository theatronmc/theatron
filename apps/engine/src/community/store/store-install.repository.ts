import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { StoreInstallFailure } from "@apeyron-engineering/store-contract";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";

/** One product version's receipt: what was installed, or why the last attempt installed nothing. */
export type StoreInstallReceipt = {
  productId: string;
  version: number;
  entitlementId: string;
  orderId: string;
  at: Date;
} & (
  | { state: "installed"; manifestDigest: string; contentDefinitionId: string }
  | { state: "failed"; reason: StoreInstallFailure }
);

interface Raw {
  product_id: string;
  version: number;
  state: "installed" | "failed";
  entitlement_id: string;
  order_id: string;
  manifest_digest: string | null;
  content_definition_id: string | null;
  reason: StoreInstallFailure | null;
  at: Date;
}

function receipt(raw: Raw): StoreInstallReceipt {
  const common = { productId: raw.product_id, version: raw.version, entitlementId: raw.entitlement_id, orderId: raw.order_id, at: raw.at };
  return raw.state === "installed"
    ? { ...common, state: "installed", manifestDigest: raw.manifest_digest!, contentDefinitionId: raw.content_definition_id! }
    : { ...common, state: "failed", reason: raw.reason! };
}

/**
 * A workspace's install receipts: one per product version, saying what was installed from which
 * order and manifest, or why the last attempt installed nothing. The workspace is the request's,
 * as for the pinned versions (`StoreItemVersionRepository`): an install runs in the request that
 * asked for it.
 */
@Injectable()
export class StoreInstallRepository {
  constructor(
    private readonly db: DataSource,
    private readonly ctx: TenantContextService,
  ) {}

  private get tenantId(): string {
    return this.ctx.requireTenantId();
  }

  /**
   * Runs `work` holding the database's lock on this product's install for the workspace, so two
   * installs of it (another engine process, a second request) never interleave. The lock is a
   * transaction's: it ends with `work`, and with its connection if the process dies.
   */
  async withInstallLock<T>(productId: string, work: () => Promise<T>): Promise<T> {
    const tenantId = this.tenantId;
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('store:install'), hashtext($1))", [`${tenantId}:${productId}`]);
      return work();
    });
  }

  async receipts(): Promise<StoreInstallReceipt[]> {
    const tenantId = this.tenantId;
    const rows = await this.db.query<Raw[]>(
      "SELECT * FROM store_installs WHERE tenant_id = $1 ORDER BY product_id, version",
      [tenantId],
    );
    return rows.map(receipt);
  }

  /** Whether any version of the product is installed in the workspace. */
  async hasInstalled(productId: string): Promise<boolean> {
    const tenantId = this.tenantId;
    const rows = await this.db.query(
      "SELECT 1 FROM store_installs WHERE tenant_id = $1 AND product_id = $2 AND state = 'installed' LIMIT 1",
      [tenantId, productId],
    );
    return rows.length > 0;
  }

  /** Records an install; it replaces a failed attempt of the same version. */
  async installed(
    done: { productId: string; version: number; entitlementId: string; orderId: string; manifestDigest: string; contentDefinitionId: string },
  ): Promise<void> {
    const tenantId = this.tenantId;
    await this.db.query(
      `INSERT INTO store_installs (tenant_id, product_id, version, state, entitlement_id, order_id, manifest_digest, content_definition_id)
       VALUES ($1, $2, $3, 'installed', $4, $5, $6, $7)
       ON CONFLICT (tenant_id, product_id, version) DO UPDATE SET state = 'installed', entitlement_id = EXCLUDED.entitlement_id,
         order_id = EXCLUDED.order_id, manifest_digest = EXCLUDED.manifest_digest,
         content_definition_id = EXCLUDED.content_definition_id, reason = NULL, at = now()
       WHERE store_installs.state = 'failed'`,
      [tenantId, done.productId, done.version, done.entitlementId, done.orderId, done.manifestDigest, done.contentDefinitionId],
    );
  }

  /** Records why an attempt installed nothing; an installed version keeps its receipt. */
  async failed(
    attempt: { productId: string; version: number; entitlementId: string; orderId: string; reason: StoreInstallFailure; manifestDigest?: string },
  ): Promise<void> {
    const tenantId = this.tenantId;
    await this.db.query(
      `INSERT INTO store_installs (tenant_id, product_id, version, state, entitlement_id, order_id, manifest_digest, reason)
       VALUES ($1, $2, $3, 'failed', $4, $5, $6, $7)
       ON CONFLICT (tenant_id, product_id, version) DO UPDATE SET entitlement_id = EXCLUDED.entitlement_id,
         order_id = EXCLUDED.order_id, manifest_digest = EXCLUDED.manifest_digest, reason = EXCLUDED.reason, at = now()
       WHERE store_installs.state = 'failed'`,
      [tenantId, attempt.productId, attempt.version, attempt.entitlementId, attempt.orderId, attempt.manifestDigest ?? null, attempt.reason],
    );
  }
}
