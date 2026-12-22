import type { Entitlement, StoreOwnedProduct } from "@apeyron-engineering/store-contract";
import { entitlementIdSchema } from "@apeyron-engineering/store-contract/schemas";
import type { StoreInstallReceipt } from "./store-install.repository.ts";

export type Wanted = Entitlement & { version: number };

const itemsOf = (entitlements: readonly Entitlement[], productId: string) =>
  entitlements.filter(
    (entitlement) => entitlement.productRef.type === "item" && entitlement.productRef.id === productId,
  );

const itemProducts = (entitlements: readonly Entitlement[]) => [
  ...new Set(
    entitlements
      .filter((entitlement) => entitlement.productRef.type === "item")
      .map((entitlement) => entitlement.productRef.id),
  ),
];

export function isRefunded(entitlements: readonly Entitlement[], productId: string): boolean {
  const mine = itemsOf(entitlements, productId);
  return mine.length > 0 && mine.every((entitlement) => entitlement.state !== "active");
}

export function isWithdrawalPending(entitlements: readonly Entitlement[], productId: string): boolean {
  if (isRefunded(entitlements, productId)) return false;
  const standing = itemsOf(entitlements, productId).filter((entitlement) => entitlement.state === "active");
  return standing.length > 0 && standing.every((entitlement) => entitlement.withdrawalPending === true);
}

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
  const entitlements = owned ?? [];
  for (const productId of itemProducts(entitlements)) {
    const product = entry(productId);
    const mine = itemsOf(entitlements, productId);
    product.refunded = isRefunded(entitlements, productId);
    if (isWithdrawalPending(entitlements, productId)) product.withdrawalPending = true;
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
    const installed = product.installedVersion;
    product.updateAvailable =
      !product.refunded &&
      !product.withdrawalPending &&
      product.latestVersion !== null &&
      installed !== null &&
      product.latestVersion > installed;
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
