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
const base64url = (length: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${length}}$`), "Expected unpadded base64url");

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
  items: z.array(
    z.custom<StoreProduct>(value => {
      if (typeof value !== "object" || value === null) return false;
      const product = value as Partial<StoreProduct>;
      return typeof product.id === "string" && typeof product.slug === "string"
        && typeof product.title === "string" && typeof product.version === "number"
        && (SELF_HOSTED_PRODUCT_KINDS as readonly string[]).includes(product.kind as string)
        && Array.isArray(product.prices) && Array.isArray(product.components);
    }, "Expected an item or bundle product"),
  ).max(MAX_SHELF_PAGE),
  total: z.int().min(0),
  /** Optional: a store that names itself is shown by that name. */
  store: z.object({ name: z.string().min(1).max(80) }).optional(),
});
export type CatalogPage = z.infer<typeof catalogPageSchema>;

// Instance link
//
// The link is a one-time exchange, as in the OAuth device flow with PKCE:
//  1. The engine keeps a random secret `verifier` and starts a link with its `verifierChallenge`.
//  2. A person approves the link at `approveUrl`, signed in to the store, and picks a workspace.
//     The challenge method is S256, the only one: `BASE64URL(SHA256(ASCII(verifier)))`, unpadded.
//     The verifier is 43 to 128 characters of RFC 7636's unreserved set, from a CSPRNG, and is
//     never sent before the exchange. A store compares the recomputed challenge in constant time.
//  3. The engine reads the link's state until it is `approved`, then exchanges `{linkId, verifier}`
//     for the `instanceToken`, issued once. A status read never returns a token.
// The store fixes its return address to `instanceOrigin` when the link starts and never takes
// another from a later request; `instanceOrigin` must serve the instance's
// `/.well-known/theatron-instance` document.

const origin = z.url().refine(value => {
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && value === url.origin;
}, "Expected an origin without a path");

/** A PKCE verifier (RFC 7636): 43 to 128 characters of `A-Z a-z 0-9 - . _ ~`. */
const verifier = z.string().regex(/^[A-Za-z0-9\-._~]{43,128}$/, "Expected a verifier of 43 to 128 unreserved characters");

export const instanceLinkStartRequestSchema = z.strictObject({
  /** The origin the instance's `.well-known/theatron-instance` is served from. */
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

export const instanceLinkExchangeRequestSchema = z.strictObject({ linkId: id, verifier });
export type InstanceLinkExchangeRequest = z.infer<typeof instanceLinkExchangeRequestSchema>;

/** Issued once per approved link; a second exchange fails. */
export const instanceLinkExchangeResponseSchema = z.object({
  instanceToken: z.string().min(1).max(512),
  workspace: z.object({ id, name: z.string().min(1).max(120) }),
});
export type InstanceLinkExchangeResponse = z.infer<typeof instanceLinkExchangeResponseSchema>;

/** The instance disconnects itself with its credential; the owner's own revoke gives the same state. */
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

export const checkoutLineSchema = z.strictObject({
  ref: productRefSchema,
  quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
});
export type CheckoutLine = z.infer<typeof checkoutLineSchema>;

export const checkoutSessionRequestSchema = z.strictObject({
  lines: z.array(checkoutLineSchema).min(1).max(MAX_CHECKOUT_LINES),
});
export type CheckoutSessionRequest = z.infer<typeof checkoutSessionRequestSchema>;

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

export const orderSchema = z.object({
  id,
  sessionId: id,
  state: z.enum(ORDER_STATES),
  lines: z.array(orderLineSchema).min(1).max(MAX_CHECKOUT_LINES),
  /** Null until the order is priced. */
  total: moneySchema.nullable(),
  /** The withdrawal waiver the buyer accepted; both are null until the order is paid. */
  waiverVersion: z.string().min(1).max(64).nullable(),
  waiverAcceptedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
}).refine(
  order => !["paid", "refunded"].includes(order.state)
    || (order.waiverVersion !== null && order.waiverAcceptedAt !== null),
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
  refundedAt: timestamp.nullable(),
});
export type Entitlement = z.infer<typeof entitlementSchema>;

export const entitlementListSchema = z.object({ entitlements: z.array(entitlementSchema) });
export type EntitlementList = z.infer<typeof entitlementListSchema>;

// Signed manifest

const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "Expected a lowercase hex SHA-256");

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

/** Where a store publishes the keys its manifests are signed with. */
export const STORE_KEYS_PATH = "/v1/store/keys";

export const storeKeysSchema = z.object({
  keys: z.array(z.object({
    keyId: id,
    algorithm: z.literal("Ed25519"),
    /** The 32 raw public-key bytes, unpadded base64url. */
    publicKey: base64url(43),
    /** Null while the key still signs; a retired key still verifies what it signed. */
    retiredAt: timestamp.nullable(),
  })),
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
  "PRODUCT_NOT_FOUND",
  "PRODUCT_NOT_SELLABLE",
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
 * `INSTANCE_UNVERIFIED`: the instance's `/.well-known/theatron-instance` did not confirm its
 * `instanceOrigin` and `instanceId`, at link start or at approval. `LINK_PENDING`: not approved yet.
 * `LINK_ALREADY_EXCHANGED`: the credential was issued once already. `VERIFIER_MISMATCH`: the
 * verifier does not match the challenge. `STORE_INCOMPATIBLE`: an answer this version cannot read.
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
