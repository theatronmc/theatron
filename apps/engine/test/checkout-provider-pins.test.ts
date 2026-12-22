import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  CHECKOUT_PROVIDER_MANIFEST,
  checkoutProviderPins,
} from "engine/modules/core/services/checkout-provider-pins.ts";

test("the checkout's provider manifest resolves to the file in the plugin app", () => {
  expect(isAbsolute(CHECKOUT_PROVIDER_MANIFEST)).toBe(true);
  expect(CHECKOUT_PROVIDER_MANIFEST.endsWith("/apps/plugin/dependencies.yml")).toBe(true);
  expect(existsSync(CHECKOUT_PROVIDER_MANIFEST)).toBe(true);
});

test("the checkout's provider pins load without a 503", () => {
  expect(() => checkoutProviderPins("1.21.4")).not.toThrow();
});

test("an unreadable manifest is a 503 that names the file", () => {
  expect(() => checkoutProviderPins("1.21.4", "/nonexistent/dependencies.yml")).toThrow(
    "/nonexistent/dependencies.yml",
  );
});
