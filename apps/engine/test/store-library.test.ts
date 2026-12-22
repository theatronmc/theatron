import { expect, test } from "bun:test";
import type { Entitlement } from "@apeyron-engineering/store-contract";
import {
  isRefunded,
  isWithdrawalPending,
  libraryOf,
  refundsOf,
  toInstall,
} from "engine/community/store/store-library.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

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
    new Set(),
  );
  expect(products.find((product) => product.productId === "sword")?.bundleIds).toEqual(["pack-a", "pack-b"]);
  expect(products.find((product) => product.productId === "shield")?.bundleIds).toBeUndefined();
});

test("a refunded product stays only while installed; a failure shows only for the newest version", () => {
  const products = libraryOf(
    [
      entitlement("e1", "sword", { state: "refunded" }),
      entitlement("e2", "shield", { state: "refunded" }),
      entitlement("e3", "bow", { latestVersion: 2 }),
    ],
    [
      {
        productId: "sword",
        version: 1,
        entitlementId: "e1",
        orderId: "order-1",
        at,
        state: "installed",
        manifestDigest: "a".repeat(64),
        contentDefinitionId: "d1",
      },
      {
        productId: "bow",
        version: 1,
        entitlementId: "e3",
        orderId: "order-1",
        at,
        state: "failed",
        reason: "download-failed",
      },
    ],
    new Set(),
  );
  expect(products.map((product) => [product.productId, product.state, product.refunded])).toEqual([
    ["sword", "installed", true],
    ["bow", "available", false],
  ]);
});

const installed = (productId: string, version: number) =>
  ({
    productId,
    version,
    entitlementId: "e",
    orderId: "order-1",
    at,
    state: "installed",
    manifestDigest: "a".repeat(64),
    contentDefinitionId: "d",
  }) as const;

test("a newer version of an installed product is an update; a failed update keeps the installed version and says why", () => {
  const products = libraryOf(
    [
      entitlement("e1", "sword", { latestVersion: 3 }),
      entitlement("e2", "bow", { latestVersion: 2 }),
      entitlement("e3", "axe", { latestVersion: 2 }),
    ],
    [
      installed("sword", 1),
      {
        productId: "sword",
        version: 3,
        entitlementId: "e1",
        orderId: "order-1",
        at,
        state: "failed",
        reason: "signature-invalid",
      },
      installed("bow", 1),
      installed("bow", 2),
      installed("axe", 1),
      // An older version's failure says nothing about the newest.
      {
        productId: "axe",
        version: 3,
        entitlementId: "e3",
        orderId: "order-1",
        at,
        state: "failed",
        reason: "not-found",
      },
    ],
    new Set(),
  );
  expect(
    products.map(({ productId, installedVersion, latestVersion, updateAvailable, updateFailure }) => [
      productId,
      installedVersion,
      latestVersion,
      updateAvailable,
      updateFailure,
    ]),
  ).toEqual([
    ["sword", 1, 3, true, "signature-invalid"],
    ["bow", 2, 2, false, undefined],
    ["axe", 1, 2, true, undefined],
  ]);
});

test("a refund holds without the store: from the engine's record when unreachable or not listed; a purchase that stands clears it", () => {
  const receipts = [installed("sword", 1), installed("bow", 1)];
  const unreachable = libraryOf(null, receipts, new Set(["sword"]));
  expect(
    unreachable.map(({ productId, refunded, latestVersion, updateAvailable }) => [
      productId,
      refunded,
      latestVersion,
      updateAvailable,
    ]),
  ).toEqual([
    ["sword", true, null, false],
    ["bow", false, null, false],
  ]);
  // Listed again and standing (bought again): the store's answer decides.
  const bought = libraryOf(
    [entitlement("e1", "sword", { latestVersion: 2 }), entitlement("e0", "sword", { state: "refunded" })],
    receipts,
    new Set(["sword"]),
  );
  expect(bought.find((product) => product.productId === "sword")).toMatchObject({
    refunded: false,
    latestVersion: 2,
    updateAvailable: true,
  });
  // Refunded at the store: no update, even with a newer version.
  const refunded = libraryOf(
    [entitlement("e1", "sword", { latestVersion: 2, state: "refunded" })],
    receipts,
    new Set(),
  );
  expect(refunded.find((product) => product.productId === "sword")).toMatchObject({
    refunded: true,
    updateAvailable: false,
    state: "installed",
  });
});

test("one refund rule: a product is refunded when the store lists it and no purchase of it stands", () => {
  const list = [
    entitlement("e1", "sword", { state: "refunded", refundedAt: "2026-02-01T00:00:00.000Z" }),
    entitlement("e2", "sword", { state: "refunded", refundedAt: "2026-01-15T00:00:00.000Z" }),
    entitlement("e3", "bow", { state: "refunded" }),
    entitlement("e4", "bow", { latestVersion: 3 }),
    entitlement("e5", "bow", { latestVersion: 2 }),
    entitlement("e6", "pack", { productRef: { type: "bundle", id: "pack" }, state: "refunded" }),
  ];
  expect([
    isRefunded(list, "sword"),
    isRefunded(list, "bow"),
    isRefunded(list, "pack"),
    isRefunded(list, "axe"),
  ]).toEqual([true, false, false, false]);
  const { refunded, standing } = refundsOf(list);
  expect([...refunded]).toEqual([["sword", new Date("2026-01-15T00:00:00.000Z")]]);
  expect([...standing]).toEqual(["bow"]);
  expect(toInstall(list).map((wanted) => [wanted.productRef.id, wanted.id, wanted.version])).toEqual([
    ["bow", "e4", 3],
  ]);
});

test("a pending withdrawal is not a refund: it stands, installs nothing, offers no update, and is listed flagged", () => {
  const owned = [
    entitlement("e1", "sword", { latestVersion: 2, withdrawalPending: true }),
    entitlement("e2", "shield", { withdrawalPending: true }),
    // Bought again in another order that stands: the pending one does not hold it back.
    entitlement("e3", "bow", { withdrawalPending: true }),
    entitlement("e4", "bow", { latestVersion: 2 }),
  ];
  expect(
    ["sword", "shield", "bow"].map((productId) => [
      isRefunded(owned, productId),
      isWithdrawalPending(owned, productId),
    ]),
  ).toEqual([
    [false, true],
    [false, true],
    [false, false],
  ]);
  expect(isWithdrawalPending([entitlement("e5", "axe", { state: "refunded" })], "axe")).toBe(false);
  expect(toInstall(owned).map((wanted) => [wanted.productRef.id, wanted.id])).toEqual([["bow", "e4"]]);
  const { refunded, standing } = refundsOf(owned);
  expect([[...refunded.keys()], [...standing].sort(compareCodeUnits)]).toEqual([[], ["bow", "shield", "sword"]]);

  const products = libraryOf(
    owned,
    [
      installed("sword", 1),
      {
        productId: "shield",
        version: 1,
        entitlementId: "e2",
        orderId: "order-1",
        at,
        state: "failed",
        reason: "refunded",
      },
    ],
    new Set(),
  );
  expect(
    products.map(({ productId, state, refunded, withdrawalPending, updateAvailable, failure }) => [
      productId,
      state,
      refunded,
      withdrawalPending,
      updateAvailable,
      failure,
    ]),
  ).toEqual([
    ["sword", "installed", false, true, false, undefined],
    ["shield", "available", false, true, undefined, undefined],
    ["bow", "available", false, undefined, undefined, undefined],
  ]);
});
