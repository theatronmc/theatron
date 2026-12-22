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

const PLACE_ROW_KINDS: readonly string[] = [CONTENT_KIND.REGION, CONTENT_KIND.WORLD_POINT];

export interface PlaceKeyHolder {
  id: string;
  key: string;
  source: "row" | "page";
  holding: PlaceKeyHolding;
}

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
