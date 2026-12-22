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
export const STORE_FAILURES = ["STORE_UNAVAILABLE", "STORE_INCOMPATIBLE", "RATE_LIMITED", "STORE_REQUEST_INVALID"] as const;
export type StoreFailure = (typeof STORE_FAILURES)[number];

export { storeShelfSearch } from "./shelf-search.ts";

/**
 * The runtime schemas are in `@apeyron-engineering/store-contract/schemas`. Their types are
 * re-exported here, so a consumer of the root type-checks against zod's types but never loads zod.
 */
export type * from "./schemas.ts";
