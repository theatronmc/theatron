import type { ProductKind, StoreProductPage, StoreShelfQuery } from "@apeyron-engineering/store-contract";

export abstract class StoreSource {
  abstract readonly name: string | null;
  abstract products(workspaceId: string, query: StoreShelfQuery): Promise<StoreProductPage>;
  abstract kinds(): Promise<ProductKind[]>;
}

function none(): never {
  throw new Error("No store is configured");
}

export const NO_STORE: StoreSource = { name: null, products: none, kinds: none };
