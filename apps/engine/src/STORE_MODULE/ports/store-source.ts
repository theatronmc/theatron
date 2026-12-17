import type {
  OwnedProduct,
  ProductKind,
  StoreProductPage,
  StoreShelfQuery,
} from "@apeyron-engineering/store-contract";

/** The workspace a store answers for, and who is asking. */
export interface StoreScope {
  workspaceId: string;
  userId: string;
}

/**
 * Where the store's shelf comes from. Core sells nothing itself: an engine with no store binds
 * `NO_STORE`, and a distribution binds its own source.
 */
export abstract class StoreSource {
  /** The store's name as Studio shows it; null when there is no store. */
  abstract readonly name: string | null;
  abstract products(scope: StoreScope, query: StoreShelfQuery): Promise<StoreProductPage>;
  /** The kinds on sale now: the shelf's filter tabs. */
  abstract kinds(scope: StoreScope): Promise<ProductKind[]>;
  abstract owned(scope: StoreScope): Promise<OwnedProduct[]>;
}

function none(): never {
  throw new Error("No store is configured");
}

export const NO_STORE: StoreSource = { name: null, products: none, kinds: none, owned: none };
