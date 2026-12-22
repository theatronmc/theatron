import { expect, test } from "bun:test";
import { defaultStoreUrl, storeAddress } from "../../../scripts/dev-store.ts";

test("development uses the Theatron store when the host sets nothing", () => {
  expect(defaultStoreUrl).toBe("https://engine.theatronmc.com");
  expect(storeAddress({})).toBe(defaultStoreUrl);
});

test("development takes the host's store address, and an empty one keeps the store off", () => {
  expect(storeAddress({ COMMUNITY_STORE_URL: "http://127.0.0.1:4000" })).toBe("http://127.0.0.1:4000");
  expect(storeAddress({ COMMUNITY_STORE_URL: "" })).toBe("");
});
