import { UnprocessableEntityException } from "@nestjs/common";
import { In, IsNull, type EntityManager } from "typeorm";
import { CONTENT_KIND, type BookPageBody } from "@apeyron-engineering/shared-types";
import type { SaveCompositionUnitDto } from "engine/modules/authoring/dtos/composition-save-unit.dto.ts";
import {
  pagePlaceHoldings,
  placeKeyDuplicates,
  rowPlaceHoldings,
  samePlaceKey,
  type PlaceKey,
  type PlaceKeyHolding,
} from "engine/modules/authoring/domain/place-keys.ts";
import type { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
import { readPlacePages } from "./flow-book-state.ts";

// Place keys are unique at save (Sprint 155c, decision 4), across a composition's stored rows and its
// place pages: the save units check what they write, the placements API what it writes.

/** The row kinds holding a place key: a Region, a world point. */
const PLACE_ROW_KINDS: readonly string[] = [CONTENT_KIND.REGION, CONTENT_KIND.WORLD_POINT];

/** One live place key: the row holding it — a placement, or a page's component — and where it holds it. */
export interface PlaceKeyHolder {
  id: string;
  key: string;
  source: "row" | "page";
  holding: PlaceKeyHolding;
}

/** Every place key live in a composition, one entry per key: its Region and world-point rows', and its place pages'. */
export async function placeKeyHolders(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
): Promise<PlaceKeyHolder[]> {
  const rows = await manager.find(Placement, {
    select: { id: true, kind: true, key: true, body: true },
    where: { tenantId, compositionId, kind: In([...PLACE_ROW_KINDS]), deletedAt: IsNull() },
  });
  const pages = await readPlacePages(manager, tenantId, compositionId, false);
  return [
    ...rows.flatMap((row) =>
      rowPlaceHoldings(row).map((holding) => ({ id: row.id, key: row.key, source: "row" as const, holding })),
    ),
    ...pages.flatMap(({ row, page }) =>
      pagePlaceHoldings(page).map((holding) => ({ id: row.id, key: row.key, source: "page" as const, holding })),
    ),
  ];
}

/**
 * The place keys the rows and pages a save rewrites held before it, by id: the stored Regions and
 * world points it updates (`placementsBefore`), and the place pages it rewrites (the save's previous
 * pages). A page that was no place page holds none: the book's chapters keep it from becoming one.
 */
export function placeKeysBefore(
  placements: readonly Placement[],
  previousPages: readonly CompositionComponent[],
  dto: SaveCompositionUnitDto,
): Map<string, PlaceKey[]> {
  const updated = new Set(dto.updatePlacements.map((operation) => operation.id));
  const rewritten = new Set(
    dto.updateComponents.filter((operation) => operation.body !== undefined).map((operation) => operation.id),
  );
  const places = (holdings: readonly PlaceKeyHolding[]) => holdings.map(({ place }) => place);
  return new Map([
    ...placements.filter((row) => updated.has(row.id)).map((row) => [row.id, places(rowPlaceHoldings(row))] as const),
    ...previousPages
      .filter((row) => rewritten.has(row.id))
      .map((row) => [row.id, places(pagePlaceHoldings(row.body as BookPageBody))] as const),
  ]);
}

/**
 * The place keys a save gives are held once: each key a Region, world point or page the save creates
 * holds, or one a place it rewrites holds and did not hold before it (`before`), is held by no other
 * live Region row, world-point row or place page — a Region "Senza area" still holding its key. A key
 * the save leaves where it was is not checked, so an older duplicate never blocks an unrelated save.
 */
export async function assertPlaceKeysUnique(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  dto: SaveCompositionUnitDto,
  before: ReadonlyMap<string, readonly PlaceKey[]>,
): Promise<void> {
  const created = {
    row: new Set(
      dto.createPlacements
        .filter((operation) => PLACE_ROW_KINDS.includes(operation.kind))
        .map((operation) => operation.key),
    ),
    page: new Set(
      dto.createComponents
        .filter((operation) => operation.kind === CONTENT_KIND.FLOW_PAGE)
        .map((operation) => operation.key),
    ),
  };
  if (!before.size && !created.row.size && !created.page.size) return;
  const holders = await placeKeyHolders(manager, tenantId, compositionId);
  const touched = holders.filter(({ id, key, source, holding }) => {
    const held = before.get(id);
    return held ? !held.some((place) => samePlaceKey(place, holding.place)) : created[source].has(key);
  });
  if (!touched.length) return;
  const issues = placeKeyDuplicates(
    holders.map(({ holding }) => holding),
    touched.map(({ holding }) => holding),
  );
  const [firstIssue] = issues;
  if (firstIssue)
    throw new UnprocessableEntityException({
      code: firstIssue.code,
      message: firstIssue.message,
      diagnostics: issues,
    });
}
