import { expect, test } from "bun:test";
import {
  catalogPageSchema,
  checkoutSessionIdSchema,
  checkoutSessionRequestSchema,
  checkoutSessionResponseSchema,
  entitlementListSchema,
  entitlementSchema,
  instanceLinkExchangeRequestSchema,
  instanceLinkExchangeResponseSchema,
  instanceLinkRevokeRequestSchema,
  instanceLinkStartRequestSchema,
  instanceLinkStatusSchema,
  orderSchema,
  signedManifestSchema,
  storeErrorSchema,
  storeKeysSchema,
  storeKindsSchema,
  STORE_ERROR_CODES,
  CHECKOUT_RETURN_PATH,
  INSTANCE_LINK_EXCHANGE_PATH,
  INSTANCE_LINK_PATH,
  INSTANCE_LINK_REVOKE_PATH,
  LINK_RETURN_PATH,
  LINK_CODE_QUERY,
  LINK_RETURN_QUERY,
  storeLinkCompletionSchema,
  ENTITLEMENTS_PATH,
  entitlementIdSchema,
  entitlementFilePath,
  entitlementManifestPath,
  SHA256_HEX,
  ITEM_DOCUMENT_PATH,
  itemAssetPath,
  storeItemDocumentSchema,
} from "./schemas.ts";
import { isManifestPath, isStoreUrlPath } from "./paths.ts";
import { STORE_CONTRACT_HEADER, STORE_CONTRACT_VERSION, STORE_FAILURES } from "./index.ts";

const sha = "a".repeat(64);
const at = "2026-01-02T03:04:05.000Z";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const signature = "A".repeat(86);

function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

const manifest = {
  contract: 1 as const,
  product: { productId: "sword", version: 2 },
  files: [{ path: "models/sword.json", size: 120, sha256: sha, url: "/v1/store/files/sword/2/models/sword.json" }],
  issuedAt: at,
  keyId: "key-1",
  digest: sha,
  signature,
};

test("the contract is at version 1 and names its header", () => {
  expect(STORE_CONTRACT_VERSION).toBe(1);
  expect(STORE_CONTRACT_HEADER).toBe("Theatron-Store-Contract");
  expect(signedManifestSchema.safeParse({ ...manifest, contract: 2 }).success).toBe(false);
});

test("a checkout of items and bundles parses and takes no return address", () => {
  const body = {
    lines: [
      { ref: { type: "item" as const, id: "sword" }, quantity: 2 },
      { ref: { type: "bundle" as const, id: "kit" }, priceId: "price-1", quantity: 1 },
    ],
  };
  expect(checkoutSessionRequestSchema.parse(body)).toEqual(body);
  expect(checkoutSessionRequestSchema.safeParse({ lines: [{ ...body.lines[1], priceId: "" }] }).success).toBe(false);
  expect(checkoutSessionRequestSchema.safeParse({ ...body, successUrl: "https://a.example.test/" }).success).toBe(
    false,
  );
  expect(
    checkoutSessionResponseSchema.safeParse({
      sessionId: "cs_1",
      checkoutUrl: "https://pay.example.test/cs_1",
      expiresAt: at,
    }).success,
  ).toBe(true);
});

test("a response with fields this version does not know still parses, with them left out", () => {
  const product = { id: "p1", kind: "item", slug: "sword", title: "Sword", version: 1, prices: [], components: [] };
  const page = catalogPageSchema.parse({
    items: [product],
    total: 1,
    store: { name: "Theatron", logo: "x" },
    nextCursor: "abc",
  });
  expect<unknown>(page).toEqual({ items: [product], total: 1, store: { name: "Theatron" } });
  expect(storeKindsSchema.parse(["item", "bundle"])).toEqual(["item", "bundle"]);
  expect(
    storeErrorSchema.safeParse({ error: { code: "RATE_LIMITED", message: "x", docs: "y" }, trace: "z" }).success,
  ).toBe(true);
  expect(instanceLinkStatusSchema.safeParse({ linkId: "l", state: "pending", at, extra: 1 }).success).toBe(true);
});

test("a request with an unknown field is still refused", () => {
  expect(
    instanceLinkStartRequestSchema.safeParse({
      ...{ instanceOrigin: "https://a.example.test", instanceId: "i", instanceName: "n", verifierChallenge: challenge },
      extra: 1,
    }).success,
  ).toBe(false);
});

test("a signed manifest keeps the fields it does not know, since its digest covers them", () => {
  const parsed = signedManifestSchema.parse({ ...manifest, note: "x", product: { ...manifest.product, tag: "y" } });
  expect(parsed).toMatchObject({ note: "x", product: { tag: "y" } });
});

test("a checkout rejects a plan line, a zero quantity, no lines and extra fields", () => {
  const ok = { ref: { type: "item", id: "sword" }, quantity: 1 };
  for (const lines of [
    [{ ref: { type: "plan", id: "pro" }, quantity: 1 }],
    [{ ...ok, quantity: 0 }],
    [{ ...ok, quantity: 1.5 }],
    [],
    [{ ...ok, price: 1 }],
    [{ ...ok, unitAmount: 100 }],
  ])
    expect(checkoutSessionRequestSchema.safeParse({ lines }).success).toBe(false);
});

test("a link starts with the instance origin and a verifier challenge", () => {
  const start = {
    instanceOrigin: "https://studio.example.test",
    instanceId: "i-1",
    instanceName: "My server",
    verifierChallenge: challenge,
  };
  expect(instanceLinkStartRequestSchema.safeParse(start).success).toBe(true);
  for (const bad of [
    { ...start, instanceOrigin: "https://studio.example.test/path" },
    { ...start, instanceOrigin: "ftp://studio.example.test" },
    { ...start, verifierChallenge: "short" },
    { ...start, verifierChallenge: challenge + "=" },
    { ...start, returnUrl: "https://studio.example.test/" },
  ])
    expect(instanceLinkStartRequestSchema.safeParse(bad).success).toBe(false);
});

test("a link status carries a state and never a token", () => {
  for (const state of ["pending", "approved", "revoked", "expired"]) {
    expect(instanceLinkStatusSchema.safeParse({ linkId: "l", state, at }).success).toBe(true);
  }
  expect(instanceLinkStatusSchema.safeParse({ linkId: "l", state: "linked", at }).success).toBe(false);
  // A reader never keeps a credential a status should not carry.
  expect(instanceLinkStatusSchema.parse({ linkId: "l", state: "approved", at, instanceToken: "t" })).toEqual({
    linkId: "l",
    state: "approved",
    at,
  });
});

test("the exchange takes a linkId and verifier and returns the credential and workspace", () => {
  const code = "c".repeat(43);
  expect(instanceLinkExchangeRequestSchema.safeParse({ linkId: "l", verifier: "v".repeat(43), code }).success).toBe(
    true,
  );
  // The approval code is required: an approved status alone never exchanges.
  expect(instanceLinkExchangeRequestSchema.safeParse({ linkId: "l", verifier: "v".repeat(43) }).success).toBe(false);
  expect(
    instanceLinkExchangeRequestSchema.safeParse({ linkId: "l", verifier: "v".repeat(43), code: "short" }).success,
  ).toBe(false);
  expect(instanceLinkExchangeRequestSchema.safeParse({ linkId: "l", verifier: "short", code }).success).toBe(false);
  expect(
    instanceLinkExchangeRequestSchema.safeParse({ linkId: "l", verifier: "v".repeat(43) + "!", code }).success,
  ).toBe(false);
  expect(
    instanceLinkExchangeResponseSchema.safeParse({ instanceToken: "t", workspace: { id: "w", name: "Studio" } })
      .success,
  ).toBe(true);
  expect(instanceLinkExchangeRequestSchema.safeParse({ linkId: "l", verifier: "A1-._~".repeat(8), code }).success).toBe(
    true,
  );
  expect(
    instanceLinkExchangeResponseSchema.safeParse({ instanceToken: "t".repeat(513), workspace: { id: "w", name: "S" } })
      .success,
  ).toBe(false);
  expect(instanceLinkExchangeResponseSchema.safeParse({ instanceToken: "t" }).success).toBe(false);
  expect(instanceLinkRevokeRequestSchema.safeParse({ linkId: "l" }).success).toBe(true);
});

test("an order carries its total and waiver, null until paid", () => {
  const order = {
    id: "o1",
    sessionId: "cs_1",
    state: "paid",
    total: { currency: "EUR", unitAmount: 499 },
    lines: [{ ref: { type: "item", id: "sword" }, quantity: 1, title: "Sword" }],
    waiverVersion: "2026-01",
    waiverAcceptedAt: at,
    createdAt: at,
    updatedAt: at,
  };
  expect(orderSchema.safeParse(order).success).toBe(true);
  expect(
    orderSchema.safeParse({ ...order, state: "pending", total: null, waiverVersion: null, waiverAcceptedAt: null })
      .success,
  ).toBe(true);
  expect(orderSchema.safeParse({ ...order, state: "cancelled" }).success).toBe(false);
  for (const state of ["paid", "refunded"]) {
    expect(orderSchema.safeParse({ ...order, state, waiverVersion: null, waiverAcceptedAt: null }).success).toBe(false);
    expect(orderSchema.safeParse({ ...order, state, waiverAcceptedAt: null }).success).toBe(false);
  }
  expect(
    orderSchema.safeParse({ ...order, state: "failed", waiverVersion: null, waiverAcceptedAt: null }).success,
  ).toBe(true);
  const noWaiver = without(order, "waiverVersion");
  expect(orderSchema.safeParse(noWaiver).success).toBe(false);
  expect(orderSchema.safeParse({ ...order, total: { currency: "EUR", amount: 499 } }).success).toBe(false);
});

test("an entitlement points to its product and bundle; a list holds many", () => {
  const entitlement = {
    id: "e1",
    orderId: "o1",
    productRef: { type: "item", id: "sword" },
    latestVersion: 3,
    state: "active",
    bundleRef: { type: "bundle", id: "kit" },
    grantedAt: at,
    refundedAt: null,
  };
  expect(entitlementSchema.safeParse(entitlement).success).toBe(true);
  const alone = without(entitlement, "bundleRef");
  expect(entitlementSchema.safeParse(alone).success).toBe(true);
  expect(entitlementSchema.safeParse({ ...entitlement, state: "revoked" }).success).toBe(false);
  expect(entitlementSchema.safeParse({ ...entitlement, withdrawalPending: true }).success).toBe(true);
  expect(entitlementSchema.safeParse({ ...entitlement, withdrawalPending: false }).success).toBe(true);
  expect(entitlementSchema.safeParse({ ...entitlement, withdrawalPending: "yes" }).success).toBe(false);
  expect(entitlementSchema.safeParse({ ...entitlement, productRef: { type: "plan", id: "pro" } }).success).toBe(false);
  expect(entitlementListSchema.safeParse({ entitlements: [entitlement, alone] }).success).toBe(true);
});

function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Expected an item at index ${index}`);
  return item;
}

test("a signed manifest parses; files need sha256 and a store-relative url", () => {
  expect(signedManifestSchema.parse(manifest)).toEqual(manifest);
  const file = nth(manifest.files, 0);
  const withFile = (extra: object) => ({ ...manifest, files: [{ ...file, ...extra }] });
  const noSha = without(file, "sha256");
  expect(signedManifestSchema.safeParse({ ...manifest, files: [noSha] }).success).toBe(false);
  expect(signedManifestSchema.safeParse(withFile({ sha256: "ABC" })).success).toBe(false);
  for (const url of ["https://evil.example.test/a", "//evil.example.test/a", "a/b", ""]) {
    expect([url, signedManifestSchema.safeParse(withFile({ url })).success]).toEqual([url, false]);
  }
  expect(signedManifestSchema.safeParse({ ...manifest, files: [] }).success).toBe(false);
});

test("manifest paths reject traversal, drive prefixes, backslashes and NUL", () => {
  const file = nth(manifest.files, 0);
  for (const path of [
    "../a.json",
    "/a.json",
    "a//b",
    "a\\b",
    "./a",
    "C:/a.json",
    "c:a",
    "a\0b",
    "a:b/c",
    "CON",
    "dir/nul.txt",
    "Com1.json",
    "lpt9",
  ]) {
    expect([path, signedManifestSchema.safeParse({ ...manifest, files: [{ ...file, path }] }).success]).toEqual([
      path,
      false,
    ]);
  }
});

test("a manifest rejects duplicate paths, also ignoring case", () => {
  const file = nth(manifest.files, 0);
  const other = { ...file, path: "Models/Sword.json" };
  expect(signedManifestSchema.safeParse({ ...manifest, files: [file, { ...file }] }).success).toBe(false);
  expect(signedManifestSchema.safeParse({ ...manifest, files: [file, other] }).success).toBe(false);
  expect(
    signedManifestSchema.safeParse({ ...manifest, files: [file, { ...file, path: "models/shield.json" }] }).success,
  ).toBe(true);
});

test("a manifest signature is 64 bytes of unpadded base64url", () => {
  for (const bad of [
    "",
    "A".repeat(85),
    "A".repeat(87),
    "A".repeat(85) + "=",
    "A".repeat(85) + "+",
    "A".repeat(85) + " ",
  ]) {
    expect([bad, signedManifestSchema.safeParse({ ...manifest, signature: bad }).success]).toEqual([bad, false]);
  }
  const unsigned = without(manifest, "signature");
  expect(signedManifestSchema.safeParse(unsigned).success).toBe(false);
  const noKey = without(manifest, "keyId");
  expect(signedManifestSchema.safeParse(noKey).success).toBe(false);
});

test("published keys list Ed25519 public keys by keyId", () => {
  const key = { keyId: "key-1", algorithm: "Ed25519", publicKey: "B".repeat(43), retiredAt: null };
  expect(storeKeysSchema.safeParse({ keys: [key] }).success).toBe(true);
  expect(storeKeysSchema.safeParse({ keys: [{ ...key, algorithm: "RSA" }] }).success).toBe(false);
  expect(storeKeysSchema.safeParse({ keys: [{ ...key, publicKey: "short" }] }).success).toBe(false);
});

test("a catalog page holds items and bundles only", () => {
  const product = {
    id: "p1",
    kind: "item",
    slug: "sword",
    title: "Sword",
    version: 1,
    prices: [],
    components: [],
  };
  expect(catalogPageSchema.safeParse({ items: [product], total: 1 }).success).toBe(true);
  expect(catalogPageSchema.safeParse({ items: [product], total: 1, store: { name: "Theatron" } }).success).toBe(true);
  expect(catalogPageSchema.safeParse({ items: [product], total: 1, store: { name: "" } }).success).toBe(false);
  expect(catalogPageSchema.safeParse({ items: [{ ...product, kind: "plan" }], total: 1 }).success).toBe(false);
  expect(catalogPageSchema.safeParse({ items: [{ id: "p1" }], total: 1 }).success).toBe(false);
});

test("every failure an engine reports to Studio is a known error code", () => {
  for (const code of STORE_FAILURES) expect(STORE_ERROR_CODES).toContain(code);
});

test("an error body names a known code; a rate limit may say when to retry", () => {
  for (const code of [
    "ENTITLEMENT_REFUNDED",
    "CREDENTIAL_INVALID",
    "INSTANCE_UNVERIFIED",
    "LINK_PENDING",
    "LINK_ALREADY_EXCHANGED",
    "VERIFIER_MISMATCH",
    "LINK_CODE_MISMATCH",
    "CHECKOUT_EXPIRED",
  ]) {
    expect(STORE_ERROR_CODES).toContain(code as never);
    expect(storeErrorSchema.safeParse({ error: { code, message: "x" } }).success).toBe(true);
  }
  expect(
    storeErrorSchema.safeParse({ error: { code: "RATE_LIMITED", message: "Slow down", retryAfterSeconds: 30 } })
      .success,
  ).toBe(true);
  expect(
    storeErrorSchema.safeParse({ error: { code: "RATE_LIMITED", message: "x", retryAfterSeconds: -1 } }).success,
  ).toBe(false);
  expect(storeErrorSchema.safeParse({ error: { code: "NOPE", message: "x" } }).success).toBe(false);
  expect(STORE_ERROR_CODES).not.toContain("STORE_OFF" as never);
});

test("the link's store paths sit under the link path, and the return paths are paths on the instance", () => {
  for (const path of [INSTANCE_LINK_EXCHANGE_PATH, INSTANCE_LINK_REVOKE_PATH])
    expect(path.startsWith(INSTANCE_LINK_PATH + "/")).toBe(true);
  for (const path of [LINK_RETURN_PATH, CHECKOUT_RETURN_PATH]) {
    expect(new URL(path, "https://studio.example.test").pathname).toBe(path);
  }
  expect(LINK_RETURN_QUERY).not.toBe(LINK_CODE_QUERY);
});

test("Studio hands its engine only a link's id and code", () => {
  const code = "c".repeat(43);
  expect(storeLinkCompletionSchema.safeParse({ linkId: "l", code }).success).toBe(true);
  expect(storeLinkCompletionSchema.safeParse({ linkId: "l" }).success).toBe(false);
  expect(
    storeLinkCompletionSchema.safeParse({ linkId: "l", code, returnUrl: "https://evil.example.test" }).success,
  ).toBe(false);
});

test("a checkout session id stays inside its path segment", () => {
  expect(checkoutSessionIdSchema.safeParse("cs_" + "A".repeat(32)).success).toBe(true);
  for (const bad of ["", "../links", "cs%2F1", "cs 1", "x".repeat(129)]) {
    expect([bad, checkoutSessionIdSchema.safeParse(bad).success]).toEqual([bad, false]);
  }
});

test("an entitlement's manifest sits under its own path segment, and its id cannot leave it", () => {
  expect(entitlementManifestPath("ent_1", 3)).toBe(`${ENTITLEMENTS_PATH}/ent_1/versions/3/manifest`);
  expect(isStoreUrlPath(entitlementManifestPath("ent_1", 3))).toBe(true);
  expect(entitlementFilePath("ent_1", 3, sha)).toBe(`${ENTITLEMENTS_PATH}/ent_1/versions/3/files/${sha}`);
  expect(isStoreUrlPath(entitlementFilePath("ent_1", 3, sha))).toBe(true);
  expect(SHA256_HEX.test(sha)).toBe(true);
  expect(SHA256_HEX.test("A".repeat(64))).toBe(false);
  expect(
    entitlementIdSchema.safeParse("0b7c3d1e-0000-4000-8000-000000000001_0b7c3d1e-0000-4000-8000-000000000002").success,
  ).toBe(true);
  for (const bad of ["", "..", "a/b", "a%2Fb", "a.b", "x".repeat(129)]) {
    expect([bad, entitlementIdSchema.safeParse(bad).success]).toEqual([bad, false]);
  }
});

test("an item's document and assets sit at paths a manifest may name", () => {
  expect(isManifestPath(ITEM_DOCUMENT_PATH)).toBe(true);
  expect(itemAssetPath(sha, "texture")).toBe(`assets/${sha}.png`);
  expect(itemAssetPath(sha, "model")).toBe(`assets/${sha}.json`);
  expect(isManifestPath(itemAssetPath(sha, "model"))).toBe(true);
});

test("an item document names its pinned version and keeps fields a later store adds", () => {
  const document = {
    kind: "item",
    productVersionId: "0b7c3d1e-0000-4000-8000-000000000001",
    itemVersionId: "0b7c3d1e-0000-4000-8000-000000000002",
    itemVersion: 2,
    slug: "sword",
    bedrockCoverage: { level: "full", reasons: [] },
    document: { assets: [] },
  };
  expect(storeItemDocumentSchema.parse({ ...document, later: true })).toMatchObject({ later: true });
  expect(storeItemDocumentSchema.safeParse({ ...document, bedrockCoverage: null }).success).toBe(true);
  for (const bad of [
    { slug: "Sword" },
    { slug: "../x" },
    { itemVersion: 0 },
    { kind: "skin" },
    { itemVersionId: "v1" },
    { document: [] },
  ]) {
    expect([bad, storeItemDocumentSchema.safeParse({ ...document, ...bad }).success]).toEqual([bad, false]);
  }
});
