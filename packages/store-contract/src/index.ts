export const PRODUCT_KINDS = [
  "plan",
  "bundle",
  "entitlement",
  "extension",
  "skin",
  "gesture_pack",
  "item",
  "flow",
  "wallet_topup",
  "ai_topup",
  "gift",
] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

export const PRICE_CURRENCIES = ["EUR", "COIN"] as const;
export type PriceCurrency = (typeof PRICE_CURRENCIES)[number];

export const STORE_SORTS = ["featured", "price_asc", "price_desc", "newest"] as const;
export type StoreSort = (typeof STORE_SORTS)[number];

export const SHELF_AVAILABILITIES = ["limited", "permanent"] as const;
export type ShelfAvailability = (typeof SHELF_AVAILABILITIES)[number];

/** As in `shared-types`, which is AGPL: the contract stays Apache-2.0 on its own. */
export const ITEM_RARITIES = ["common", "uncommon", "rare", "epic"] as const;
export type ItemRarity = (typeof ITEM_RARITIES)[number];

export type RefundPolicy = "withdrawal" | "none";

export const MAX_SHELF_PAGE = 50;

/** The shelf's filters and order. The store applies every one; the browser never does. */
export interface StoreShelfQuery {
  kinds?: ProductKind[];
  search?: string;
  /** In `currency`'s units: cents for EUR, whole coins for COIN. */
  minPrice?: number;
  maxPrice?: number;
  currencies?: PriceCurrency[];
  availability?: ShelfAvailability;
  hideOwned?: boolean;
  priceIds?: string[];
  sort?: StoreSort;
  /** The currency the price bracket and a price sort read; currencies never convert. */
  currency?: PriceCurrency;
  limit?: number;
  offset?: number;
}

export interface StoreOfferPromotion {
  id: string;
  title: string;
  percentOff: number;
  endsAt: string | null;
}

/** An amount in a currency's smallest unit (cents for EUR, whole coins for COIN). */
export interface StoreMoney {
  currency: PriceCurrency;
  unitAmount: number;
}

export interface StorePrice extends StoreMoney {
  id: string;
  listAmount: number;
  promotion: StoreOfferPromotion | null;
  kind: "one_time" | "recurring";
  interval: "year" | null;
}

export type ProductRequirement =
  | { kind: "extension"; id: string; range: string }
  | { kind: "feature"; key: string; value: boolean | number | string }
  | { kind: "product"; slug: string }
  | { kind: "plugin"; min: string }
  | { kind: "target"; any: string[] }
  | { kind: "binding"; family: string; subjectKey: string; label: string };

/**
 * How an item's card is drawn. Addresses are absolute or a path on the engine's API origin, fetched
 * with the Studio session; original files are linked only while the workspace holds them.
 */
export interface StoreItemPreview {
  textureUrls: Record<string, string>;
  modelUrl: string | null;
  imageUrl: string | null;
  rarity: ItemRarity | null;
  bedrockCoverage: unknown;
}

export interface StoreSkinPreview {
  key: string;
  imageUrl: string | null;
}

export interface StoreBundleSkins {
  count: number;
  cover: StoreSkinPreview;
}

export interface StoreBundleItems {
  count: number;
  cover: StoreItemPreview | null;
}

export interface StoreDrawing {
  skin: StoreSkinPreview | null;
  skins: StoreBundleSkins | null;
  item: StoreItemPreview | null;
  items: StoreBundleItems | null;
}

export interface StoreBundleComponent extends StoreDrawing {
  productId: string;
  quantity: number;
  kind: ProductKind;
  subkind: string | null;
  title: string;
  description: string | null;
  coverUrl: string | null;
  payload: unknown;
}

export interface StoreProduct extends StoreDrawing {
  id: string;
  kind: ProductKind;
  subkind: string | null;
  slug: string;
  title: string;
  description: string | null;
  media: Record<string, string>;
  coverUrl: string | null;
  rank: number | null;
  refundPolicy: RefundPolicy;
  version: number;
  payload: unknown;
  requirements: ProductRequirement[];
  prices: StorePrice[];
  owned: boolean;
  components: StoreBundleComponent[];
}

export interface StoreInfo {
  name: string;
}

export interface StoreProductPage {
  items: StoreProduct[];
  total: number;
  store?: StoreInfo;
}

export type StoreStatus = { enabled: false } | { enabled: true; name: string };

export const STORE_LINK_ENDINGS = ["expired", "declined", "refused"] as const;
export type StoreLinkEnding = (typeof STORE_LINK_ENDINGS)[number];

/**
 * A workspace's link to its store, as an engine tells Studio. The credential never leaves the
 * engine. `unavailable`: no store, or one this engine does not link to. `pending` carries the page
 * where the person approves; `unlinked` may say how the last attempt ended.
 */
export type StoreLinkView =
  | { state: "unavailable" }
  | { state: "unlinked"; ended?: StoreLinkEnding }
  | {
      state: "pending";
      approveUrl: string;
      expiresAt: string;
      /**
       * Set by a check when the store reports the link approved: it now waits only for the one-time
       * code the browser carried back. A browser that lost that code can only start again.
       */
      approved?: true;
    }
  | { state: "linked"; workspace: { id: string; name: string }; linkedAt: string };

/** What disconnecting did: the local credential is always gone; `revokedAtStore` is false when the store could not be told. */
export interface StoreUnlinkResult {
  revokedAtStore: boolean;
}

/**
 * Why an engine did not install a version it owns, as it records and tells Studio. The manifest's
 * own checks (`ManifestFailure`): `malformed`, `contract-unsupported`, `key-unknown`, `key-invalid`,
 * `digest-mismatch`, `signature-invalid`. A file's: `size-mismatch`, `sha256-mismatch`, `too-large`.
 * `product-mismatch`: the manifest is for another product or version. `content-invalid`: the item
 * it delivers is not one this engine can install. `refunded`, `not-found`: the store no longer
 * serves it. `download-failed`: the store could not be reached or a download broke off.
 * `copy-edited`: the workspace kept saving its copy while an update ran; the update wrote nothing.
 * `install-failed`: anything else.
 */
export const STORE_INSTALL_FAILURES = [
  "malformed",
  "contract-unsupported",
  "key-unknown",
  "key-invalid",
  "digest-mismatch",
  "signature-invalid",
  "size-mismatch",
  "sha256-mismatch",
  "too-large",
  "product-mismatch",
  "content-invalid",
  "refunded",
  "not-found",
  "download-failed",
  "copy-edited",
  "install-failed",
] as const;
export type StoreInstallFailure = (typeof STORE_INSTALL_FAILURES)[number];

/**
 * One product a workspace owns from its store, as an engine tells Studio. `installed`: a copy is
 * in the workspace (it stays, and works, whatever the store says later). `available`: owned and not
 * installed. `failed`: the last attempt installed nothing, for `failure`. `latestVersion` is null
 * when the store could not be asked, or no longer lists it for the linked workspace.
 */
export interface StoreOwnedProduct {
  productId: string;
  state: "installed" | "available" | "failed";
  installedVersion: number | null;
  latestVersion: number | null;
  /**
   * Every purchase of it was refunded or withdrawn from. The engine keeps this once the store said
   * it, so it holds with the store unreachable or the workspace disconnected. A refunded product is
   * never installed or updated again; a copy already installed stays and keeps working.
   */
  refunded: boolean;
  /**
   * A withdrawal from its purchase is pending at the store: not a refund (nothing is recorded as
   * one), but nothing is installed or updated until it is settled, and it is not bought again.
   */
  withdrawalPending?: boolean;
  bundleIds?: string[];
  failure?: StoreInstallFailure;
  at?: string;
  updateAvailable?: boolean;
  updateFailure?: StoreInstallFailure;
}

/**
 * How the workspace's link to its store stands for its library: `linked`, `unlinked` (never
 * connected, or disconnected), or `refused` (the store no longer accepts its credential, for
 * example after the store's owner revoked it). Installed products stay in every case; installing
 * and updating need `linked`.
 */
export type StoreLibraryLink = "linked" | "unlinked" | "refused";

/**
 * What a workspace owns from its store. `reachable` is false when only the local record answered:
 * the store was unreachable, or the workspace is not linked (`link`).
 */
export interface StoreLibrary {
  reachable: boolean;
  link?: StoreLibraryLink;
  products: StoreOwnedProduct[];
}

export interface StoreInstallOutcome {
  productId: string;
  version: number;
  state: "installed" | "failed";
  failure?: StoreInstallFailure;
}

export interface StoreInstallResult {
  outcomes: StoreInstallOutcome[];
  library: StoreLibrary;
}

/**
 * The version of what a self-hosted engine and a store exchange. It changes only when a reader of
 * the previous version could misread a body. Every request carries it in `STORE_CONTRACT_HEADER`,
 * as in `Theatron-Store-Contract: 1`; a store that cannot serve it answers
 * `CONTRACT_VERSION_UNSUPPORTED`.
 */
export const STORE_CONTRACT_VERSION = 1;
export const STORE_CONTRACT_HEADER = "Theatron-Store-Contract";

/**
 * Why an engine could not read its store, as it tells Studio (`{ error: { code } }`): the store
 * is down, answers off-contract, is rate limiting this engine, or refused the request itself.
 */
export const STORE_FAILURES = [
  "STORE_UNAVAILABLE",
  "STORE_INCOMPATIBLE",
  "RATE_LIMITED",
  "STORE_REQUEST_INVALID",
] as const;
export type StoreFailure = (typeof STORE_FAILURES)[number];

export { storeShelfSearch } from "./shelf-search.ts";

export type * from "./schemas.ts";
