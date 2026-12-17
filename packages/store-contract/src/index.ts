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

export interface StoreProductPage {
  items: StoreProduct[];
  total: number;
}

/** Whether this engine has a store, and whose. */
export type StoreStatus = { enabled: false } | { enabled: true; name: string };
