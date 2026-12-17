import type { ProductKind, StoreProductPage, StoreShelfQuery } from "@apeyron-engineering/store-contract";

/**
 * Where the store's shelf comes from. Core sells nothing itself: an engine with no store binds
 * `NO_STORE`, and a distribution binds its own source.
 */
export abstract class StoreSource {
  /** The store's name as Studio shows it; null when there is no store. */
  abstract readonly name: string | null;
  /** One page of the shelf as `workspaceId` sees it, its own holdings marked. */
  abstract products(workspaceId: string, query: StoreShelfQuery): Promise<StoreProductPage>;
  /** The kinds on sale now: the shelf's filter tabs. */
  abstract kinds(): Promise<ProductKind[]>;
}

function none(): never {
  throw new Error("No store is configured");
}

export const NO_STORE: StoreSource = { name: null, products: none, kinds: none };
