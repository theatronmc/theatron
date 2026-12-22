import { z } from "zod";
import { MAX_SHELF_PAGE, PRICE_CURRENCIES, PRODUCT_KINDS, STORE_CONTRACT_VERSION } from "./index.ts";
import type { ProductKind, StoreMoney, StoreProduct } from "./index.ts";
import { hasUniquePaths, isManifestPath, isStoreUrlPath } from "./paths.ts";

/**
 * What a self-hosted engine and a store exchange to link an instance, buy items and bundles and
 * fetch what was bought. Each schema is the runtime check for the type of the same name; a
 * reader parses every body it receives and a writer builds only what parses.
 *
 * Every request carries `Theatron-Store-Contract: <STORE_CONTRACT_VERSION>`. After linking, a
 * request is authenticated with the instance credential (`instanceToken`).
 *
 * Self-hosted purchases are items and bundles only: plans, top-ups and the other kinds are not
 * sold to a linked instance, and a checkout line cannot name them.
 *
 * Requests are strict: an unknown field is refused. Responses are read leniently: a reader ignores
 * fields it does not know, so a store can add fields without breaking an older engine. The one
 * exception is the signed manifest, which keeps unknown fields because its digest covers them.
 */

const id = z.string().min(1).max(128);
const timestamp = z.iso.datetime();
const base64url = (length: number) =>
  z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${length}}$`), "Expected unpadded base64url");

/** The kinds a linked instance may buy. */
export const SELF_HOSTED_PRODUCT_KINDS = ["item", "bundle"] as const satisfies readonly ProductKind[];
export type SelfHostedProductKind = (typeof SELF_HOSTED_PRODUCT_KINDS)[number];

/** One amount: the shape of a shelf price's `currency` and `unitAmount`, and of an order total. */
export const moneySchema = z.object({
  currency: z.enum(PRICE_CURRENCIES),
  unitAmount: z.int().min(0),
}) satisfies z.ZodType<StoreMoney>;

/** A product (or bundle) as a line names it. A plan is not a valid `type`. */
const productRefShape = { type: z.enum(SELF_HOSTED_PRODUCT_KINDS), id };
export const productRefSchema = z.strictObject(productRefShape);
export type ProductRef = z.infer<typeof productRefSchema>;
/** The same reference as a response carries it. */
const productRefReply = z.object(productRefShape);

/** One published version of one product. */
export const productVersionRefSchema = z.looseObject({
  productId: id,
  version: z.int().min(1),
});
export type ProductVersionRef = z.infer<typeof productVersionRefSchema>;

// Catalog

/** The kinds on sale now, as a store answers `kinds`. */
export const storeKindsSchema = z.array(z.enum(PRODUCT_KINDS)).max(PRODUCT_KINDS.length);

/**
 * One page of the self-hosted shelf: the existing shelf's `StoreProductPage`, narrowed to items
 * and bundles. Only the fields a reader relies on are checked; the rest is the shelf's own shape.
 */
export const catalogPageSchema = z.object({
  items: z
    .array(
      z.custom<StoreProduct>((value) => {
        if (typeof value !== "object" || value === null) return false;
        const product = value as Partial<StoreProduct>;
        return (
          typeof product.id === "string" &&
          typeof product.slug === "string" &&
          typeof product.title === "string" &&
          typeof product.version === "number" &&
          (SELF_HOSTED_PRODUCT_KINDS as readonly string[]).includes(product.kind as string) &&
          Array.isArray(product.prices) &&
          Array.isArray(product.components)
        );
      }, "Expected an item or bundle product"),
    )
    .max(MAX_SHELF_PAGE),
  total: z.int().min(0),
  /** Optional: a store that names itself is shown by that name. */
  store: z.object({ name: z.string().min(1).max(80) }).optional(),
});
export type CatalogPage = z.infer<typeof catalogPageSchema>;

// Instance link
//
// The link is a one-time exchange, as in the OAuth authorization-code flow with PKCE:
//  1. The engine keeps a random secret `verifier` and starts a link with its `verifierChallenge`.
//     The challenge method is S256, the only one: `BASE64URL(SHA256(ASCII(verifier)))`, unpadded.
//     The verifier is 43 to 128 characters of RFC 7636's unreserved set, from a CSPRNG, and is
//     never sent before the exchange. A store compares the recomputed challenge in constant time.
//  2. A person approves the link at `approveUrl`, signed in to the store, and picks a workspace.
//     The store then sends the browser to `instanceOrigin` plus `LINK_RETURN_PATH`, with
//     `?<LINK_RETURN_QUERY>=<linkId>&<LINK_CODE_QUERY>=<code>`: a one-time approval code, 32 random
//     bytes, which the store keeps only hashed and which expires with the link. Declining returns
//     the browser there too, without a code.
//  3. The engine exchanges `{linkId, verifier, code}` once for the `instanceToken`. A status read
//     never returns a token, and an approved status alone is never enough to exchange.
// The store fixes its return address to `instanceOrigin` when the link starts and never takes
// another from a later request. A store never calls the instance: most run behind home routers.
// Anyone can start a link naming any origin, so neither the origin nor the person's approval
// proves the engine: the code does. It reaches only the browser at `instanceOrigin`, which hands
// it to the engine there; that engine exchanges it only for the link it started itself.

/** Where a store serves links: `POST` starts one, `GET <path>/<linkId>` reads its state. */
export const INSTANCE_LINK_PATH = "/v1/store/links";
/** `POST`: the one-time exchange of `{linkId, verifier, code}` for the credential. */
export const INSTANCE_LINK_EXCHANGE_PATH = "/v1/store/links/exchange";
/** `POST`, with the credential: the instance disconnects itself. */
export const INSTANCE_LINK_REVOKE_PATH = "/v1/store/links/revoke";
/** Where on `instanceOrigin` the browser comes back after approving or declining. */
export const LINK_RETURN_PATH = "/store/link/return";
/** The return address's query naming the link. */
export const LINK_RETURN_QUERY = "link";
/** The return address's query carrying the approval code, present only after an approval. */
export const LINK_CODE_QUERY = "code";

const origin = z.url().refine((value) => {
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && value === url.origin;
}, "Expected an origin without a path");

/** A PKCE verifier (RFC 7636): 43 to 128 characters of `A-Z a-z 0-9 - . _ ~`. */
const verifier = z
  .string()
  .regex(/^[A-Za-z0-9\-._~]{43,128}$/, "Expected a verifier of 43 to 128 unreserved characters");

/** A link's id, as a store issues it. */
export const instanceLinkIdSchema = id;
/** A link's one-time approval code: 32 random bytes, unpadded base64url. */
export const instanceLinkCodeSchema = base64url(43);

/**
 * What Studio hands its engine when the store sends the browser back after an approval: the link's
 * id and its one-time code, both read from the return address. Nothing else.
 */
export const storeLinkCompletionSchema = z.strictObject({ linkId: instanceLinkIdSchema, code: instanceLinkCodeSchema });
export type StoreLinkCompletion = z.infer<typeof storeLinkCompletionSchema>;

export const instanceLinkStartRequestSchema = z.strictObject({
  /**
   * Studio's origin on the instance: the only place the store returns a browser to. A store may
   * refuse one it would not send a browser to (`INSTANCE_UNVERIFIED`).
   */
  instanceOrigin: origin,
  /** Stable across restarts of the same installation. */
  instanceId: id,
  instanceName: z.string().min(1).max(120),
  /** Method S256 only: `BASE64URL(SHA256(ASCII(verifier)))`, unpadded, 43 characters. */
  verifierChallenge: base64url(43),
});
export type InstanceLinkStartRequest = z.infer<typeof instanceLinkStartRequestSchema>;

export const instanceLinkStartResponseSchema = z.object({
  linkId: id,
  approveUrl: z.url(),
  expiresAt: timestamp,
});
export type InstanceLinkStartResponse = z.infer<typeof instanceLinkStartResponseSchema>;

export const INSTANCE_LINK_STATES = ["pending", "approved", "revoked", "expired"] as const;
export type InstanceLinkState = (typeof INSTANCE_LINK_STATES)[number];

/** The state only, never a credential. `at` is when the link entered `state` (`expiresAt` while pending). */
export const instanceLinkStatusSchema = z.object({
  linkId: id,
  state: z.enum(INSTANCE_LINK_STATES),
  at: timestamp,
});
export type InstanceLinkStatus = z.infer<typeof instanceLinkStatusSchema>;

export const instanceLinkExchangeRequestSchema = z.strictObject({ linkId: id, verifier, code: instanceLinkCodeSchema });
export type InstanceLinkExchangeRequest = z.infer<typeof instanceLinkExchangeRequestSchema>;

/**
 * Issued once per approved link; a second exchange fails. The store keeps one live credential per
 * instance and workspace: issuing one revokes any earlier one for the same pair.
 */
export const instanceLinkExchangeResponseSchema = z.object({
  instanceToken: z.string().min(1).max(512),
  workspace: z.object({ id, name: z.string().min(1).max(120) }),
});
export type InstanceLinkExchangeResponse = z.infer<typeof instanceLinkExchangeResponseSchema>;

/**
 * The instance disconnects itself, sending its credential as `Authorization: Bearer <instanceToken>`;
 * the owner's own revoke gives the same state. A credential that is unknown or already revoked is
 * `CREDENTIAL_INVALID`.
 */
export const instanceLinkRevokeRequestSchema = z.strictObject({ linkId: id });
export type InstanceLinkRevokeRequest = z.infer<typeof instanceLinkRevokeRequestSchema>;

// Checkout

export const MAX_CHECKOUT_LINES = 20;
export const MAX_LINE_QUANTITY = 99;

/**
 * After paying or cancelling, the store returns the browser to `instanceOrigin` (recorded when the
 * instance was linked) plus this path, with `?session=<sessionId>`. A request names no return address.
 */
export const CHECKOUT_RETURN_PATH = "/store/checkout/return";
/** The return address's query naming the checkout session. */
export const CHECKOUT_RETURN_QUERY = "session";

/**
 * Where a linked engine opens a checkout session (`POST`, with the credential) and reads the
 * session's order (`GET <path>/<sessionId>`, with the same credential). A session belongs to the
 * link that opened it: any other credential reads it as `ORDER_NOT_FOUND`.
 */
export const CHECKOUT_SESSION_PATH = "/v1/store/checkout/sessions";
/**
 * A checkout session's id where it travels in an address (`<CHECKOUT_SESSION_PATH>/<id>`, the
 * return query): URL-safe characters only, so it can never step out of its path segment.
 */
export const checkoutSessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

/**
 * One line: a product, optionally the shelf price the buyer saw, and a quantity. The store prices
 * every line itself when the buyer pays; `priceId` only picks among the product's prices, and a
 * price the store no longer offers is `PRODUCT_NOT_SELLABLE`. Without it the store takes the
 * product's price in euros. A product the workspace already owns, its purchase standing, is
 * `PRODUCT_ALREADY_OWNED`: for a bundle, the bundle itself (owning some of its items is no bar).
 */
export const checkoutLineSchema = z.strictObject({
  ref: productRefSchema,
  priceId: id.optional(),
  quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
});
export type CheckoutLine = z.infer<typeof checkoutLineSchema>;

export const checkoutSessionRequestSchema = z.strictObject({
  lines: z.array(checkoutLineSchema).min(1).max(MAX_CHECKOUT_LINES),
});
export type CheckoutSessionRequest = z.infer<typeof checkoutSessionRequestSchema>;

/**
 * `checkoutUrl` is the store's own page, where a person signed in to the store accepts the
 * withdrawal waiver and pays; no payment field ever appears on the instance. `expiresAt` bounds
 * how long the session waits for that person to start paying (`CHECKOUT_EXPIRED` after it).
 */
export const checkoutSessionResponseSchema = z.object({
  sessionId: id,
  checkoutUrl: z.url(),
  expiresAt: timestamp,
});
export type CheckoutSessionResponse = z.infer<typeof checkoutSessionResponseSchema>;

// Orders and entitlements

export const ORDER_STATES = ["pending", "paid", "failed", "refunded"] as const;
export type OrderState = (typeof ORDER_STATES)[number];

export const orderLineSchema = z.object({
  ref: productRefReply,
  quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
  title: z.string().max(200),
});
export type OrderLine = z.infer<typeof orderLineSchema>;

/**
 * A checkout session's order, as the engine that opened the session reads it. `id` is the store's
 * order once the buyer has started paying, and the session's id until then. A payment counts only
 * after the payment provider's signed confirmation reaches the store: `paid` never comes from the
 * browser's return alone.
 */
export const orderSchema = z
  .object({
    id,
    sessionId: id,
    state: z.enum(ORDER_STATES),
    lines: z.array(orderLineSchema).min(1).max(MAX_CHECKOUT_LINES),
    /** Null until the order is priced. */
    total: moneySchema.nullable(),
    /** The withdrawal waiver the buyer accepted before paying; both are null until they accept it. */
    waiverVersion: z.string().min(1).max(64).nullable(),
    waiverAcceptedAt: timestamp.nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .refine(
    (order) =>
      !["paid", "refunded"].includes(order.state) || (order.waiverVersion !== null && order.waiverAcceptedAt !== null),
    { message: "A paid or refunded order carries its waiver", path: ["waiverVersion"] },
  );
export type Order = z.infer<typeof orderSchema>;

export const ENTITLEMENT_STATES = ["active", "refunded"] as const;
export type EntitlementState = (typeof ENTITLEMENT_STATES)[number];

/** The right to use one product. A bundle yields one entitlement per component. */
export const entitlementSchema = z.object({
  id,
  orderId: id,
  productRef: productRefReply,
  /** The newest version the owner may pull. Which version is installed is the engine's own record. */
  latestVersion: z.int().min(1),
  state: z.enum(ENTITLEMENT_STATES),
  /** The bundle line this came from; absent when bought on its own. */
  bundleRef: productRefReply.optional(),
  grantedAt: timestamp,
  /** When the purchase was refunded (state `refunded`); null while it stands. */
  refundedAt: timestamp.nullable(),
  /**
   * The buyer asked to withdraw from the purchase and it is not refunded yet: it still stands
   * (state `active`, `refundedAt` null, and it cannot be bought again), but nothing of it is served
   * (`ENTITLEMENT_REFUNDED`) until the withdrawal is settled. The store sends it only as `true`.
   */
  withdrawalPending: z.boolean().optional(),
});
export type Entitlement = z.infer<typeof entitlementSchema>;

export const entitlementListSchema = z.object({ entitlements: z.array(entitlementSchema) });
export type EntitlementList = z.infer<typeof entitlementListSchema>;

// Delivery
//
// Delivery is pulled: the store never calls the instance. A linked engine lists its workspace's
// entitlements at `ENTITLEMENTS_PATH` and reads the signed manifest of a version it may pull at
// `entitlementManifestPath`, both with `Authorization: Bearer <instanceToken>`; it fetches each
// file at the manifest's `url` with the same credential. Another workspace's entitlement is
// `ENTITLEMENT_NOT_FOUND`, a version it may not pull `MANIFEST_NOT_FOUND`, and a refunded or
// withdrawn purchase `ENTITLEMENT_REFUNDED`: nothing of it is served any more.

export const ENTITLEMENTS_PATH = "/v1/store/entitlements";

/** An entitlement's id where it travels in an address: URL-safe, so it never leaves its path segment. */
export const entitlementIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

/** Where the signed manifest of `version` of an entitlement's product is read. */
export function entitlementManifestPath(entitlementId: string, version: number): string {
  return `${ENTITLEMENTS_PATH}/${encodeURIComponent(entitlementId)}/versions/${version}/manifest`;
}

/** Where a file of `version` of an entitlement's product is fetched, by its digest. */
export function entitlementFilePath(entitlementId: string, version: number, sha256: string): string {
  return `${ENTITLEMENTS_PATH}/${encodeURIComponent(entitlementId)}/versions/${version}/files/${sha256}`;
}

/** A lowercase hex SHA-256, as a manifest names every digest. */
export const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * An item's manifest holds its document at `ITEM_DOCUMENT_PATH` and each asset the document binds
 * at `assets/<sha256>.png` (a texture) or `assets/<sha256>.json` (a model), nothing else.
 */
export const ITEM_DOCUMENT_PATH = "item.json";

/** Where an item's manifest holds the asset with this digest. */
export function itemAssetPath(sha256: string, kind: "texture" | "model"): string {
  return `assets/${sha256}.${kind === "texture" ? "png" : "json"}`;
}

/**
 * The file at `ITEM_DOCUMENT_PATH`: the item's content definition without its `id` (the engine
 * gives it a key from `slug`), and the version it is pinned to as an official copy. Covered by the
 * manifest's signature through its `sha256`.
 */
export const storeItemDocumentSchema = z.looseObject({
  kind: z.literal("item"),
  /** The product version this copy was sold as; provenance only. */
  productVersionId: z.uuid(),
  /** The item version the copy is pinned to, and its number. */
  itemVersionId: z.uuid(),
  itemVersion: z.int().min(1),
  /** The key the engine allocates from, `_2`, `_3`… on a clash. */
  slug: z.string().regex(/^[a-z0-9][a-z0-9_]{0,95}$/),
  /** What a Bedrock player gets of the item, as the version was sold with; null when not known. */
  bedrockCoverage: z
    .looseObject({ level: z.string().max(32), reasons: z.array(z.string().max(500)).max(50) })
    .nullable(),
  document: z.record(z.string(), z.unknown()),
});
export type StoreItemDocument = z.infer<typeof storeItemDocumentSchema>;

// Signed manifest

const sha256 = z.string().regex(SHA256_HEX, "Expected a lowercase hex SHA-256");

/** The path rules are in `paths.ts`, shared with the verifier. */
export const manifestPathSchema = z.string().refine(isManifestPath, "Expected a relative path inside the product");

/**
 * A file's `url` is a path on the store API origin, fetched with the instance credential, so a
 * manifest cannot send the credential elsewhere.
 */
const manifestUrl = z.string().refine(isStoreUrlPath, "Expected a path on the store API origin");

export const manifestFileSchema = z.looseObject({
  path: manifestPathSchema,
  size: z.int().min(0),
  sha256,
  url: manifestUrl,
});
export type ManifestFile = z.infer<typeof manifestFileSchema>;

/**
 * What the signature covers: every field of the manifest but `digest` and `signature`. A verifier
 * recomputes the digest from the canonical document and verifies the signature over that value; it
 * never trusts the received `digest`, only compares it and rejects on a mismatch.
 * Canonical form is RFC 8785 (JSON Canonicalization Scheme): object keys sorted by UTF-16 code
 * units, arrays kept in the order given. `files` is ordered by the issuer; a reader neither sorts nor reorders it.
 */
export const manifestDocumentSchema = z.looseObject({
  contract: z.literal(STORE_CONTRACT_VERSION),
  product: productVersionRefSchema,
  files: z.array(manifestFileSchema).min(1).max(10_000).refine(hasUniquePaths, "Paths must be unique, ignoring case"),
  issuedAt: timestamp,
  /** Which published key signed it (see `storeKeysSchema`). */
  keyId: id,
});
export type ManifestDocument = z.infer<typeof manifestDocumentSchema>;

export const signedManifestSchema = manifestDocumentSchema.extend({
  /** Lowercase hex SHA-256 of the canonical document. */
  digest: sha256,
  /** Ed25519 over the 32 raw digest bytes: 64 bytes, unpadded base64url. */
  signature: base64url(86),
});
export type SignedManifest = z.infer<typeof signedManifestSchema>;

/** Where a store publishes the keys its manifests are signed with (public: no credential). */
export const STORE_KEYS_PATH = "/v1/store/keys";

export const storeKeysSchema = z.object({
  keys: z.array(
    z.object({
      keyId: id,
      algorithm: z.literal("Ed25519"),
      /** The 32 raw public-key bytes, unpadded base64url. */
      publicKey: base64url(43),
      /** Null while the key still signs; a retired key still verifies what it signed. */
      retiredAt: timestamp.nullable(),
    }),
  ),
});
export type StoreKeys = z.infer<typeof storeKeysSchema>;

// Errors

export const STORE_ERROR_CODES = [
  "CONTRACT_VERSION_UNSUPPORTED",
  "CREDENTIAL_INVALID",
  "INSTANCE_NOT_LINKED",
  "LINK_EXPIRED",
  "LINK_REVOKED",
  "INSTANCE_UNVERIFIED",
  "LINK_PENDING",
  "LINK_ALREADY_EXCHANGED",
  "VERIFIER_MISMATCH",
  "LINK_CODE_MISMATCH",
  "PRODUCT_NOT_FOUND",
  "PRODUCT_NOT_SELLABLE",
  "PRODUCT_ALREADY_OWNED",
  "CHECKOUT_INVALID",
  "CHECKOUT_EXPIRED",
  "ORDER_NOT_FOUND",
  "ENTITLEMENT_NOT_FOUND",
  "ENTITLEMENT_REFUNDED",
  "MANIFEST_NOT_FOUND",
  "RATE_LIMITED",
  "STORE_UNAVAILABLE",
  "STORE_INCOMPATIBLE",
  "STORE_REQUEST_INVALID",
] as const;
/**
 * `INSTANCE_UNVERIFIED`: the store will not return a browser to this `instanceOrigin` (for example
 * plain HTTP outside loopback); the store does not call the instance to check it.
 * `LINK_PENDING`: not approved yet.
 * `LINK_ALREADY_EXCHANGED`: the credential was issued once already. `VERIFIER_MISMATCH`: the
 * verifier does not match the challenge. `LINK_CODE_MISMATCH`: the approval code is not the one
 * the store issued for this link. `STORE_INCOMPATIBLE`: an answer this version cannot read.
 * `STORE_REQUEST_INVALID`: the store refused a request as malformed.
 */
export type StoreErrorCode = (typeof STORE_ERROR_CODES)[number];

export const storeErrorSchema = z.object({
  error: z.object({
    code: z.enum(STORE_ERROR_CODES),
    message: z.string().max(500),
    /** For `RATE_LIMITED`: when to retry. */
    retryAfterSeconds: z.int().min(0).optional(),
  }),
});
export type StoreError = z.infer<typeof storeErrorSchema>;
