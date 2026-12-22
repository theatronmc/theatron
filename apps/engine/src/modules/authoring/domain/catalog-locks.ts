import { canonicalJson, type PublicationCatalog } from "@apeyron-engineering/shared-types";

export function catalogChanged(previous?: PublicationCatalog, next?: PublicationCatalog): boolean {
  return next !== undefined && (!previous || canonicalJson(previous) !== canonicalJson(next));
}

export interface CatalogPackRef {
  productId: string;
  slug: string;
  title: string;
}

export interface SkinAccess {
  owned: ReadonlySet<string> | null;
  unlockers: ReadonlyMap<string, readonly CatalogPackRef[]>;
}

export interface CatalogLocks {
  skins: SkinAccess;
  clips: ReadonlyMap<string, readonly CatalogPackRef[]>;
}

export const EVERY_SKIN: SkinAccess = { owned: null, unlockers: new Map() };
export const NO_CATALOG_LOCKS: CatalogLocks = { skins: EVERY_SKIN, clips: new Map() };

export function skinLocked(skins: SkinAccess, presetKey: string): boolean {
  return skins.owned !== null && !skins.owned.has(presetKey);
}
