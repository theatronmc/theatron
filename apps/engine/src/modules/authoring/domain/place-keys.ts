import {
  CONTENT_KIND,
  projectPlaceNodes,
  regionRuntimeKey,
  type AuthoringResourceDiagnostic,
  type BookPageBody,
  type PlaceKeyNamespace,
} from "@apeyron-engineering/shared-types";

// Place keys are unique at save (Sprint 155c, decision 4): a Region's runtime key and a Point's or a
// Spawn's — the compiler would silently keep one of two Regions sharing a key, and the plugin refuses
// them at activation — and the row key a place publishes its resource under.

/** A key a place holds: its row key, its Region's runtime key, or its Point's or Spawn's (one namespace). */
export interface PlaceKey {
  namespace: PlaceKeyNamespace;
  key: string;
}

/** A place key where it is held, as a refusal names it: a stored row, or a place page's character node. */
export interface PlaceKeyHolding {
  place: PlaceKey;
  path: string;
  pageId?: string;
}

/** A stored row as the place keys read it. */
type PlaceRow = { kind: string; key: string; body: Record<string, unknown> };

const DUPLICATE: Readonly<Record<PlaceKeyNamespace, { code: string; message: (key: string) => string }>> = {
  placement: {
    code: "placement.key-duplicate",
    message: (key) =>
      `The key ${key} is already used by another place: each Region, Point or Spawn publishes its own resource.`,
  },
  region: {
    code: "region.key-duplicate",
    message: (key) => `The key ${key} is already used by another Region: each Region has its own key.`,
  },
  point: {
    code: "world-point.key-duplicate",
    message: (key) => `The key ${key} is already used by another Point or Spawn: Points and Spawns have unique keys.`,
  },
};

/**
 * The keys a stored Region or world point holds, on its row: its row key and its runtime key — a
 * Region's, or a world point's `body.key`. Any other row holds none of them.
 */
export function rowPlaceHoldings(row: PlaceRow): PlaceKeyHolding[] {
  const runtime: PlaceKey | null =
    row.kind === CONTENT_KIND.REGION
      ? { namespace: "region", key: regionRuntimeKey(row) }
      : row.kind === CONTENT_KIND.WORLD_POINT && typeof row.body.key === "string"
        ? { namespace: "point", key: row.body.key }
        : null;
  const path = `placements.${row.key}`;
  return runtime
    ? [
        { place: { namespace: "placement", key: row.key }, path },
        { place: runtime, path },
      ]
    : [];
}

/**
 * The keys a place page holds, as its projection claims them (`projectPlaceNodes`), on its character
 * node: its Region's, its area drawn or not, or its Point's or Spawn's, and the row key of the row it
 * stands for while it stands for one. A page breaking its own rules holds none: the save refuses it.
 */
export function pagePlaceHoldings(page: BookPageBody): PlaceKeyHolding[] {
  const projection = projectPlaceNodes([page]);
  if (!projection.ok) return [];
  return projection.claims.map(({ namespace, key, subjectNodeId }) => ({
    place: { namespace, key },
    path: `pages.${page.pageId}.nodes.${page.nodes.findIndex((node) => node.id === subjectNodeId)}`,
    pageId: page.pageId,
  }));
}

/** The place keys `next` holds that `current` — the row before a write, `null` for a new one — did not. */
export function givenPlaceHoldings(current: PlaceRow | null, next: PlaceRow): PlaceKeyHolding[] {
  const held = current ? rowPlaceHoldings(current) : [];
  return rowPlaceHoldings(next).filter(({ place }) => !held.some((before) => samePlaceKey(before.place, place)));
}

export function samePlaceKey(a: PlaceKey | null, b: PlaceKey | null): boolean {
  return a?.namespace === b?.namespace && a?.key === b?.key;
}

/**
 * Each of `touched` — a place a write gave its key — whose key another of `holdings` holds too,
 * reported on it once per key: a runtime key before the row key it often equals. A duplicate no write
 * touches stays as it is, for 155d's pre-flight: it never blocks an unrelated save.
 */
export function placeKeyDuplicates(
  holdings: readonly PlaceKeyHolding[],
  touched: readonly PlaceKeyHolding[],
): AuthoringResourceDiagnostic[] {
  const reported = new Set<string>();
  return touched
    .filter((holding) => holdings.some((other) => other !== holding && samePlaceKey(other.place, holding.place)))
    .sort((a, b) => Number(a.place.namespace === "placement") - Number(b.place.namespace === "placement"))
    .filter(({ place, path }) => !reported.has(`${path} ${place.key}`) && Boolean(reported.add(`${path} ${place.key}`)))
    .map(({ place, path, pageId }) => ({
      code: DUPLICATE[place.namespace].code,
      path,
      message: DUPLICATE[place.namespace].message(place.key),
      details: { key: place.key, ...(pageId ? { pageId } : {}) },
    }));
}
