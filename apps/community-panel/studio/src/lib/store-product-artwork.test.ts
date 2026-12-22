import { expect, test } from "bun:test";
import type { StoreItemPreview } from "@apeyron-engineering/store-contract";
import { engineUrl } from "@/lib/api-transport";
import { storeAssetUrl } from "./store-asset-url";
import { productArtwork, type ArtworkSource } from "./store-product-artwork";

const source = (overrides: Partial<ArtworkSource>): ArtworkSource => ({
  kind: "bundle",
  coverUrl: null,
  skin: null,
  skins: null,
  item: null,
  items: null,
  ...overrides,
});

const preview = (imageUrl: string | null): StoreItemPreview => ({
  textureUrls: {},
  modelUrl: null,
  imageUrl,
  rarity: "rare",
  bedrockCoverage: null,
});

test("a store path resolves on the engine's API origin; an absolute address stays as it is", () => {
  expect(storeAssetUrl("/v1/workspaces/w/store/items/i/assets/render.png")).toBe(
    engineUrl("/v1/workspaces/w/store/items/i/assets/render.png"),
  );
  expect(storeAssetUrl("https://cdn.example.test/cover.png")).toBe("https://cdn.example.test/cover.png");
  expect(storeAssetUrl("//cdn.example.test/cover.png")).toBe("//cdn.example.test/cover.png");
});

test("a skin draws from the store's preview: a skin product's own, a skin bundle's cover before its Cover", () => {
  const knight = { key: "knight", imageUrl: "/knight.png" };
  const queen = { key: "queen", imageUrl: null };
  expect(productArtwork(source({ kind: "skin", skin: knight }))).toEqual({ kind: "skin", skin: knight });
  expect(productArtwork(source({ skins: { count: 12, cover: queen }, coverUrl: "/cover.png" }))).toEqual({
    kind: "skin",
    skin: queen,
    count: 12,
  });
});

test("an item draws from its flat render; without one the Cover, then the kind's icon stand in", () => {
  const rendered = preview("/render.png");
  expect(productArtwork(source({ kind: "item", item: rendered }))).toEqual({ kind: "item", preview: rendered });
  expect(productArtwork(source({ kind: "item", item: preview(null), coverUrl: "/cover.png" }))).toEqual({
    kind: "cover",
    url: "/cover.png",
  });
  expect(productArtwork(source({ kind: "item", item: preview(null) }))).toEqual({ kind: "icon", productKind: "item" });
});

test("an item bundle shows its rarest item only when it has no Cover of its own", () => {
  const rarest = preview("/epic.png");
  expect(productArtwork(source({ items: { count: 3, cover: rarest } }))).toEqual({
    kind: "item",
    preview: rarest,
    count: 3,
  });
  expect(productArtwork(source({ items: { count: 3, cover: rarest }, coverUrl: "/bundle.png" }))).toEqual({
    kind: "cover",
    url: "/bundle.png",
  });
});
