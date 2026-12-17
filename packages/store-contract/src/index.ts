/** Bumped when a field changes meaning or goes away; new optional fields keep it. */
export const STORE_CONTRACT_VERSION = 1;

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

export const ITEM_RARITIES = ["common", "uncommon", "rare", "epic"] as const;
export type ItemRarity = (typeof ITEM_RARITIES)[number];

export type RefundPolicy = "withdrawal" | "none";

/** The most products one shelf page holds. */
export const MAX_SHELF_PAGE = 100;

/** The shelf's filters and order. The store applies every one; the browser never does. */
export interface StoreShelfQuery {
  /** None means every kind. */
  kinds?: ProductKind[];
  search?: string;
  /** In the currency's own units: cents for EUR, whole coins for COIN. */
  minPrice?: number;
  maxPrice?: number;
  currencies?: PriceCurrency[];
  availability?: ShelfAvailability;
  /** Leave out what the workspace already holds. */
  hideOwned?: boolean;
  /** Exactly these prices' products, whatever the order or page. */
  priceIds?: string[];
  sort?: StoreSort;
  /** The currency a price sort reads; currencies never convert. */
  currency?: PriceCurrency;
  limit?: number;
  offset?: number;
}

export interface StoreOfferPromotion {
  id: string;
  title: string;
  percentOff: number;
  endsAt: string | null;
  reason: "plan" | "everyone";
}

export interface StorePrice {
  id: string;
  currency: PriceCurrency;
  /** What the workspace pays now. */
  unitAmount: number;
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

export interface StoreBundleSkins {
  count: number;
  /** The cover skin's preset key, which the engine's `/api/preset-skins/:key` draws. */
  coverKey: string;
}

export interface StoreBundleItems {
  count: number;
  /** The rarest item's preview; null when none has one. */
  cover: StoreItemPreview | null;
}

/** What a product's artwork is drawn from. */
export interface StoreDrawing {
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
  /** The workspace already holds it. */
  owned: boolean;
  components: StoreBundleComponent[];
}

export interface StoreProductPage {
  items: StoreProduct[];
  total: number;
}

/** Content the workspace holds, bought or as part of a bundle. */
export interface OwnedProduct {
  productId: string;
  slug: string;
  kind: ProductKind;
  title: string;
}

/** Whether this engine has a store, and whose. */
export type StoreStatus = { enabled: false } | { enabled: true; name: string };
