import type { PriceCurrency } from "@apeyron-engineering/store-contract";

/** The currency a self-hosted store sells in: Buy picks this price, the shelf prices and filters in it. */
export const STORE_CURRENCY = "EUR" satisfies PriceCurrency;
