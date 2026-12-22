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

/** The most products one shelf page holds. */
export const MAX_SHELF_PAGE = 50;

/** The shelf's filters and order. The store applies every one; the browser never does. */
export interface StoreShelfQuery {
  /** None means every kind. */
  kinds?: ProductKind[];
  search?: string;
  /** In `currency`'s units: cents for EUR, whole coins for COIN. */
  minPrice?: number;
  maxPrice?: number;
  currencies?: PriceCurrency[];
  availability?: ShelfAvailability;
  /** Leave out what the workspace already holds. */
  hideOwned?: boolean;
  /** Exactly these prices' products, whatever the order or page. */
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
  /** `unitAmount` is what the workspace pays now. */
  listAmount: number;
  promotion: StoreOfferPromotion | null;
  kind: "one_time" | "recurring";
  interval: "year" | null;
}

/** What a product needs to run on a server. */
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
  /** Texture slot (`layer0`, ...) to its address. */
  textureUrls: Record<string, string>;
  modelUrl: string | null;
  /** A flat render anyone may see; null until one is drawn. */
  imageUrl: string | null;
  rarity: ItemRarity | null;
  /** Which Bedrock features the item covers; null when it was never measured. */
  bedrockCoverage: unknown;
}

/** A preset skin: its flat render anyone may see, and the key Studio previews it by. */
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
  /** The rarest item's preview; null when none has one. */
  cover: StoreItemPreview | null;
}

/** What a product's artwork is drawn from. */
export interface StoreDrawing {
  /** A skin sold on its own. */
  skin: StoreSkinPreview | null;
  /** A bundle of skins and nothing else. */
  skins: StoreBundleSkins | null;
  /** An official item. */
  item: StoreItemPreview | null;
  /** A bundle of items and nothing else. */
  items: StoreBundleItems | null;
}

/** One product in a bundle, without an offer of its own. */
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
  /** The workspace already holds it, bought or in a bundle. */
  owned: boolean;
  components: StoreBundleComponent[];
}

/** Who answers: the name Studio shows for the store. */
export interface StoreInfo {
  name: string;
}

export interface StoreProductPage {
  items: StoreProduct[];
  total: number;
  /** A remote store names itself; without it Studio shows the store's address. */
  store?: StoreInfo;
}

/** Whether this engine has a store, and whose. */
export type StoreStatus = { enabled: false } | { enabled: true; name: string };

/** How a link attempt ended without linking: it ran out of time, the person declined, or the store refused it. */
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
  /** The bundles it was bought in, when it came in one. */
  bundleIds?: string[];
  failure?: StoreInstallFailure;
  /** When it was installed, or when the last attempt failed. */
  at?: string;
  /** Installed, not refunded, and the store offers a newer version (`latestVersion`). */
  updateAvailable?: boolean;
  /** Why the last update to `latestVersion` installed nothing; the installed version stays. */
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
  /** Absent from an older engine: read it as `linked`. */
  link?: StoreLibraryLink;
  products: StoreOwnedProduct[];
}

/** What one install run did for a product it found owned and not installed, or for the one it updated. */
export interface StoreInstallOutcome {
  productId: string;
  version: number;
  state: "installed" | "failed";
  failure?: StoreInstallFailure;
}

/** An engine's answer to Studio's request to install what the workspace owns. */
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

/**
 * The runtime schemas are in `@apeyron-engineering/store-contract/schemas`. Their types are
 * re-exported here, so a consumer of the root type-checks against zod's types but never loads zod.
 */
export type * from "./schemas.ts";
