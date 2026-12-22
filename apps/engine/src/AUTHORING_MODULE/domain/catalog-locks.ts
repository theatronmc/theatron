import { canonicalJson, type PublicationCatalog } from "@apeyron-engineering/shared-types";

export function catalogChanged(previous?: PublicationCatalog, next?: PublicationCatalog): boolean {
  return next !== undefined && (!previous || canonicalJson(previous) !== canonicalJson(next));
}

/** A product as a lock names it: the one that would unlock the entry. */
export interface CatalogPackRef {
  productId: string;
  slug: string;
  title: string;
}

export interface SkinAccess {
  /** The preset skin keys the workspace holds; null holds every skin (an operator's frame). */
  owned: ReadonlySet<string> | null;
  /** Skin key → the products on sale that would unlock it: the skin itself, a bundle holding it. */
  unlockers: ReadonlyMap<string, readonly CatalogPackRef[]>;
}

export interface CatalogLocks {
  skins: SkinAccess;
  /** Locked clip id → the packs that would unlock it. Empty means unavailable on this installation. */
  clips: ReadonlyMap<string, readonly CatalogPackRef[]>;
}

export const EVERY_SKIN: SkinAccess = { owned: null, unlockers: new Map() };
export const NO_CATALOG_LOCKS: CatalogLocks = { skins: EVERY_SKIN, clips: new Map() };

export function skinLocked(skins: SkinAccess, presetKey: string): boolean {
  return skins.owned !== null && !skins.owned.has(presetKey);
}
