import { expect, test } from "bun:test";
import type { Entitlement } from "@apeyron-engineering/store-contract";
import { libraryOf } from "../src/community/store/store-install.service.ts";

const at = new Date("2026-01-01T00:00:00.000Z");
const entitlement = (id: string, productId: string, extra: Partial<Entitlement> = {}): Entitlement => ({
  id,
  orderId: "order-1",
  productRef: { type: "item", id: productId },
  latestVersion: 1,
  state: "active",
  grantedAt: at.toISOString(),
  refundedAt: null,
  ...extra,
});

test("a product bought in bundles names each bundle once; one bought alone names none", () => {
  const products = libraryOf(
    [
      entitlement("e1", "sword", { bundleRef: { type: "bundle", id: "pack-a" } }),
      entitlement("e2", "sword", { bundleRef: { type: "bundle", id: "pack-b" } }),
      entitlement("e3", "sword", { bundleRef: { type: "bundle", id: "pack-a" } }),
      entitlement("e4", "shield"),
    ],
    [],
  );
  expect(products.find((product) => product.productId === "sword")?.bundleIds).toEqual(["pack-a", "pack-b"]);
  expect(products.find((product) => product.productId === "shield")?.bundleIds).toBeUndefined();
});

test("a refunded product stays only while installed; a failure shows only for the newest version", () => {
  const products = libraryOf(
    [entitlement("e1", "sword", { state: "refunded" }), entitlement("e2", "shield", { state: "refunded" }), entitlement("e3", "bow", { latestVersion: 2 })],
    [
      { productId: "sword", version: 1, entitlementId: "e1", orderId: "order-1", at, state: "installed", manifestDigest: "a".repeat(64), contentDefinitionId: "d1" },
      { productId: "bow", version: 1, entitlementId: "e3", orderId: "order-1", at, state: "failed", reason: "download-failed" },
    ],
  );
  expect(products.map((product) => [product.productId, product.state, product.refunded])).toEqual([
    ["sword", "installed", true],
    ["bow", "available", false],
  ]);
});
