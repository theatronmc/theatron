import type { Entitlement, StoreOwnedProduct } from "@apeyron-engineering/store-contract";
import { entitlementIdSchema } from "@apeyron-engineering/store-contract/schemas";
import type { StoreInstallReceipt } from "./store-install.repository.ts";

/**
 * The store's list of what a workspace owns, read the way the engine acts on it: which item
 * products are refunded, which version of each to install, and what Studio shows. Pure: the
 * service reads the store and the receipts, these decide.
 */

/** One version to install, and the entitlement that owns it. */
export type Wanted = Entitlement & { version: number };

/** The item entitlements of one product. */
const itemsOf = (entitlements: readonly Entitlement[], productId: string) =>
  entitlements.filter(
    (entitlement) => entitlement.productRef.type === "item" && entitlement.productRef.id === productId,
  );

/** The item products the list names, once each. */
const itemProducts = (entitlements: readonly Entitlement[]) => [
  ...new Set(
    entitlements
      .filter((entitlement) => entitlement.productRef.type === "item")
      .map((entitlement) => entitlement.productRef.id),
  ),
];

/**
 * The refund rule: the store lists the item product for the workspace, and no purchase of it
 * stands (each was refunded or withdrawn from). One purchase standing (bought again) is enough.
 */
export function isRefunded(entitlements: readonly Entitlement[], productId: string): boolean {
  const mine = itemsOf(entitlements, productId);
  return mine.length > 0 && mine.every((entitlement) => entitlement.state !== "active");
}

/**
 * The withdrawal rule: the purchase stands (not refunded), but each standing purchase has a
 * withdrawal pending at the store. Not a refund: nothing is recorded as one. Nothing of it is
 * installed or updated until the store settles it (refunded, or standing again without the flag).
 */
export function isWithdrawalPending(entitlements: readonly Entitlement[], productId: string): boolean {
  if (isRefunded(entitlements, productId)) return false;
  const standing = itemsOf(entitlements, productId).filter((entitlement) => entitlement.state === "active");
  return standing.length > 0 && standing.every((entitlement) => entitlement.withdrawalPending === true);
}

/**
 * What the list says about refunds, for the engine's record: each product refunded, with its
 * earliest refund date (now, when the store gave none), and each product whose purchase stands
 * (a pending withdrawal included: it is not a refund).
 */
export function refundsOf(entitlements: readonly Entitlement[]): {
  refunded: Map<string, Date>;
  standing: Set<string>;
} {
  const refunded = new Map<string, Date>();
  const standing = new Set<string>();
  for (const productId of itemProducts(entitlements)) {
    if (!isRefunded(entitlements, productId)) {
      standing.add(productId);
      continue;
    }
    const dates = itemsOf(entitlements, productId).map((entitlement) =>
      new Date(entitlement.refundedAt ?? Date.now()).getTime(),
    );
    refunded.set(productId, new Date(Math.min(...dates)));
  }
  return { refunded, standing };
}

/**
 * Per item product not refunded, the standing entitlement with the newest version; an entitlement
 * with a withdrawal pending, or whose id cannot travel in a delivery address, is skipped.
 */
export function toInstall(entitlements: readonly Entitlement[]): Wanted[] {
  return itemProducts(entitlements).flatMap((productId) => {
    if (isRefunded(entitlements, productId)) return [];
    const standing = itemsOf(entitlements, productId).filter(
      (entitlement) =>
        entitlement.state === "active" &&
        entitlement.withdrawalPending !== true &&
        entitlementIdSchema.safeParse(entitlement.id).success,
    );
    const newest = standing.reduce<Entitlement | null>(
      (best, entitlement) => (!best || entitlement.latestVersion > best.latestVersion ? entitlement : best),
      null,
    );
    return newest ? [{ ...newest, version: newest.latestVersion }] : [];
  });
}

/**
 * What Studio shows per product: the store's entitlements (null when it could not be asked) joined
 * with the local receipts and the refunds the store reported before (`refunded`). The store's
 * answer decides a product's refund when it lists the product (`isRefunded`); otherwise the local
 * record does. A refunded product that is not installed is not listed; one with a withdrawal
 * pending is, flagged, with no update offered.
 */
export function libraryOf(
  owned: readonly Entitlement[] | null,
  receipts: readonly StoreInstallReceipt[],
  refunded: ReadonlySet<string>,
): StoreOwnedProduct[] {
  const products = new Map<string, StoreOwnedProduct>();
  const entry = (productId: string) => {
    let product = products.get(productId);
    if (!product) {
      product = {
        productId,
        state: "available",
        installedVersion: null,
        latestVersion: null,
        refunded: refunded.has(productId),
      };
      products.set(productId, product);
    }
    return product;
  };
  for (const productId of itemProducts(owned ?? [])) {
    const product = entry(productId);
    const mine = itemsOf(owned!, productId);
    product.refunded = isRefunded(owned!, productId);
    if (isWithdrawalPending(owned!, productId)) product.withdrawalPending = true;
    // The newest version a standing purchase offers; for a refunded product, the newest it had.
    const offered = product.refunded ? mine : mine.filter((entitlement) => entitlement.state === "active");
    product.latestVersion = Math.max(...offered.map((entitlement) => entitlement.latestVersion));
    const bundleIds = [
      ...new Set(mine.flatMap((entitlement) => (entitlement.bundleRef ? [entitlement.bundleRef.id] : []))),
    ];
    if (bundleIds.length) product.bundleIds = bundleIds;
  }
  for (const row of receipts) {
    if (row.state !== "installed") continue;
    const product = entry(row.productId);
    if ((product.installedVersion ?? 0) < row.version) {
      Object.assign(product, { state: "installed", installedVersion: row.version, at: row.at.toISOString() });
    }
  }
  for (const product of products.values()) {
    if (product.state !== "installed") continue;
    product.updateAvailable =
      !product.refunded &&
      !product.withdrawalPending &&
      product.latestVersion !== null &&
      product.latestVersion > product.installedVersion!;
  }
  for (const row of receipts) {
    const product = products.get(row.productId);
    if (
      row.state !== "failed" ||
      !product ||
      product.refunded ||
      product.withdrawalPending ||
      row.version !== product.latestVersion
    )
      continue;
    if (product.state !== "installed")
      Object.assign(product, { state: "failed", failure: row.reason, at: row.at.toISOString() });
    else if (product.updateAvailable) product.updateFailure = row.reason;
  }
  return [...products.values()].filter((product) => product.state === "installed" || !product.refunded);
}
