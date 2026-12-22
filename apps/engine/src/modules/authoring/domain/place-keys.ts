import {
  CONTENT_KIND,
  projectPlaceNodes,
  regionRuntimeKey,
  type AuthoringResourceDiagnostic,
  type BookPageBody,
  type PlaceKeyNamespace,
} from "@apeyron-engineering/shared-types";

export interface PlaceKey {
  namespace: PlaceKeyNamespace;
  key: string;
}

export interface PlaceKeyHolding {
  place: PlaceKey;
  path: string;
  pageId?: string;
}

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

function runtimeKeyOf(row: PlaceRow): PlaceKey | null {
  if (row.kind === CONTENT_KIND.REGION) return { namespace: "region", key: regionRuntimeKey(row) };
  if (row.kind === CONTENT_KIND.WORLD_POINT && typeof row.body.key === "string") {
    return { namespace: "point", key: row.body.key };
  }
  return null;
}

export function rowPlaceHoldings(row: PlaceRow): PlaceKeyHolding[] {
  const runtime = runtimeKeyOf(row);
  const path = `placements.${row.key}`;
  return runtime
    ? [
        { place: { namespace: "placement", key: row.key }, path },
        { place: runtime, path },
      ]
    : [];
}

export function pagePlaceHoldings(page: BookPageBody): PlaceKeyHolding[] {
  const projection = projectPlaceNodes([page]);
  if (!projection.ok) return [];
  return projection.claims.map(({ namespace, key, subjectNodeId }) => ({
    place: { namespace, key },
    path: `pages.${page.pageId}.nodes.${page.nodes.findIndex((node) => node.id === subjectNodeId)}`,
    pageId: page.pageId,
  }));
}

export function givenPlaceHoldings(current: PlaceRow | null, next: PlaceRow): PlaceKeyHolding[] {
  const held = current ? rowPlaceHoldings(current) : [];
  return rowPlaceHoldings(next).filter(({ place }) => !held.some((before) => samePlaceKey(before.place, place)));
}

export function samePlaceKey(a: PlaceKey | null, b: PlaceKey | null): boolean {
  return a?.namespace === b?.namespace && a?.key === b?.key;
}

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
