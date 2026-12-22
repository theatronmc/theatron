import { canonicalJson, type PublicationCatalog } from "@apeyron-engineering/shared-types";

export function catalogChanged(previous?: PublicationCatalog, next?: PublicationCatalog): boolean {
  return next !== undefined && (!previous || canonicalJson(previous) !== canonicalJson(next));
}

/**
 * What a workspace may use from AUTHORING's sold catalogs. Pure: the service gathers the products
 * and the holdings.
 *
 * - **Preset skins** (ADR-0125 §5) are locked unless held: a workspace uses a skin only while it
 *   holds its `skin` product, directly or through a bundle. An operator's frame holds them all.
 * - **Gesture clips** keep ADR-0116 §2 (Sprint 150): free unless a pack the store sells — or sold,
 *   then withdrew — lists it; holding any pack that lists it unlocks it. A draft pack locks nothing.
 */
export type CatalogUnlockKind = "gesture_pack";

/** A product as a lock names it: the one that would unlock the entry. */
export interface CatalogPackRef {
  productId: string;
  slug: string;
  title: string;
}

export interface CatalogPack {
  kind: CatalogUnlockKind;
  product: CatalogPackRef;
  /** Clip ids, from the pack's current version. */
  entries: readonly string[];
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

export function clipLocks(packs: readonly CatalogPack[], held: ReadonlySet<string>): Map<string, CatalogPackRef[]> {
  const unlocked = new Set(packs.filter((pack) => held.has(pack.product.productId)).flatMap((pack) => pack.entries));
  const locks = new Map<string, CatalogPackRef[]>();
  for (const pack of packs) {
    if (held.has(pack.product.productId)) continue;
    for (const entry of pack.entries) {
      if (!unlocked.has(entry)) locks.set(entry, [...(locks.get(entry) ?? []), pack.product]);
    }
  }
  return locks;
}

/** A skin product as the unlock service reads it: its key, and whether the store can sell it now. */
export interface SkinProductRow {
  product: CatalogPackRef;
  skinKey: string;
  onSale: boolean;
}

/** A bundle on sale and the skin products among its components. */
export interface SkinBundleRow {
  product: CatalogPackRef;
  skinProductIds: readonly string[];
}

export function skinAccess(
  skins: readonly SkinProductRow[],
  bundles: readonly SkinBundleRow[],
  held: ReadonlySet<string>,
): SkinAccess {
  const owned = new Set(skins.filter((skin) => held.has(skin.product.productId)).map((skin) => skin.skinKey));
  const keyOf = new Map(skins.map((skin) => [skin.product.productId, skin.skinKey]));
  const unlockers = new Map<string, CatalogPackRef[]>();
  const add = (key: string, product: CatalogPackRef) => {
    if (!owned.has(key)) unlockers.set(key, [...(unlockers.get(key) ?? []), product]);
  };
  for (const skin of skins) if (skin.onSale) add(skin.skinKey, skin.product);
  for (const bundle of bundles) {
    for (const productId of bundle.skinProductIds) {
      const key = keyOf.get(productId);
      if (key) add(key, bundle.product);
    }
  }
  return { owned, unlockers };
}
