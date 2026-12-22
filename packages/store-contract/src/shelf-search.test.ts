import { expect, test } from "bun:test";
import { storeShelfSearch } from "./shelf-search.ts";

test("the shelf query sends arrays as CSV and leaves empty values out", () => {
  expect(
    storeShelfSearch({
      kinds: ["skin", "item"],
      search: "  dragon ",
      minPrice: 0,
      maxPrice: 1500,
      currencies: ["EUR", "COIN"],
      availability: "limited",
      hideOwned: true,
      sort: "price_asc",
      currency: "EUR",
      limit: 24,
      offset: 48,
    }),
  ).toBe(
    "?kinds=skin%2Citem&search=dragon&minPrice=0&maxPrice=1500&currencies=EUR%2CCOIN&availability=limited" +
      "&hideOwned=true&sort=price_asc&currency=EUR&limit=24&offset=48",
  );
});

test("an empty query, empty arrays, a blank search and hideOwned off send nothing", () => {
  expect(storeShelfSearch({})).toBe("");
  expect(storeShelfSearch({ kinds: [], currencies: [], priceIds: [], search: "   ", hideOwned: false })).toBe("");
});

test("price ids travel as CSV too", () => {
  expect(storeShelfSearch({ priceIds: ["a", "b"] })).toBe("?priceIds=a%2Cb");
});
