import { ConflictException, UnprocessableEntityException } from "@nestjs/common";
import { In, IsNull, type EntityManager } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import {
  CONTENT_KIND,
  reboundPopulations,
  regionRuntimeKey,
  type BookPageBody,
} from "@apeyron-engineering/shared-types";
import type { SaveCompositionUnitDto } from "engine/modules/authoring/dtos/composition-save-unit.dto.ts";
import type { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import type { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { placePageRegions } from "engine/modules/authoring/domain/place-page-rows.ts";
import {
  populationBindingIssue,
  populationRegionMoves,
  regionCrowdIssue,
  type RegionRow,
  type RegionWrite,
} from "engine/modules/authoring/domain/region-population.ts";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
import { assertFlowBookIntegrity, projectedPlacePages, readNpcPages } from "./flow-book-state.ts";

export function writtenComponents(dto: SaveCompositionUnitDto): Set<string> {
  return new Set([
    ...dto.updateComponents.filter((operation) => operation.body !== undefined).map((operation) => operation.id),
    ...dto.createComponents.map((operation) => operation.key),
  ]);
}

export async function placementsBefore(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  dto: SaveCompositionUnitDto,
): Promise<Placement[]> {
  const ids = [...dto.updatePlacements, ...dto.deletePlacements].map((operation) => operation.id);
  if (!ids.length) return [];
  return manager.find(Placement, { where: { tenantId, compositionId, id: In(ids), deletedAt: IsNull() } });
}

export interface RegionsBefore {
  rows: Placement[];
  pages: Array<RegionRow & { id: string; subjectNodeId: string }>;
  pageIds: string[];
  createdPageKeys: string[];
}

export function touchedRegions(
  placements: readonly Placement[],
  previousPages: readonly CompositionComponent[],
  dto: SaveCompositionUnitDto,
): RegionsBefore {
  const rewritten = new Set(
    [...dto.updateComponents.filter((operation) => operation.body !== undefined), ...dto.deleteComponents].map(
      (operation) => operation.id,
    ),
  );
  return {
    rows: placements.filter((row) => row.kind === CONTENT_KIND.REGION),
    pageIds: previousPages.filter((row) => rewritten.has(row.id)).map((row) => row.id),
    createdPageKeys: dto.createComponents
      .filter((operation) => operation.kind === CONTENT_KIND.FLOW_PAGE)
      .map((operation) => operation.key),
    pages: previousPages.flatMap((row) => {
      return rewritten.has(row.id)
        ? placePageRegions(row.body as BookPageBody).map((region) => ({ id: row.id, ...region }))
        : [];
    }),
  };
}

export async function regionWrites(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  before: RegionsBefore,
): Promise<RegionWrite[]> {
  const ids = (entries: ReadonlyArray<{ id: string }>) => In(entries.map((entry) => entry.id));
  const rows = before.rows.length
    ? await manager.find(Placement, { where: { tenantId, compositionId, id: ids(before.rows), deletedAt: IsNull() } })
    : [];
  const pages = before.pages.length
    ? await manager.find(CompositionComponent, {
        where: [
          ...(before.pageIds.length ? [{ tenantId, compositionId, id: In(before.pageIds), deletedAt: IsNull() }] : []),
          ...(before.createdPageKeys.length
            ? [{ tenantId, compositionId, key: In(before.createdPageKeys), deletedAt: IsNull() }]
            : []),
        ],
      })
    : [];
  const afterRows = new Map(rows.map((row) => [row.id, row]));
  const afterSubjects = new Map(
    pages.flatMap((row) => placePageRegions(row.body as BookPageBody)).map((region) => [region.subjectNodeId, region]),
  );
  return [
    ...before.rows.map((region) => ({ before: region, after: afterRows.get(region.id) ?? null })),
    ...before.pages.map((region) => ({ before: region, after: afterSubjects.get(region.subjectNodeId) ?? null })),
  ];
}

export async function rebindPopulationPages(
  manager: EntityManager,
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
  tenantId: string,
  compositionId: string,
  writes: readonly RegionWrite[],
): Promise<number> {
  const moves = populationRegionMoves(writes);
  if (!moves.size) return 0;
  let rewritten = 0;
  for (const { row, page } of await readNpcPages(manager, tenantId, compositionId, false)) {
    const next = reboundPopulations(page, moves);
    if (next === page) continue;
    const written = await manager.update(CompositionComponent, { id: row.id, tenantId, lockVersion: row.lockVersion }, {
      body: next,
      lockVersion: () => '"lock_version" + 1',
    } as QueryDeepPartialEntity<CompositionComponent>);
    if (!written.affected) throw new ConflictException("An NPC page changed during the save. Reload and try again.");
    rewritten++;
  }
  if (rewritten) await assertFlowBookIntegrity(manager, kinds, modules, tenantId, compositionId, false);
  return rewritten;
}

export async function assertRegionCrowds(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  dto: SaveCompositionUnitDto,
  regionsBefore: readonly Placement[],
): Promise<void> {
  const before = new Map(regionsBefore.map((row) => [row.id, row]));
  const created = dto.createPlacements
    .filter((operation) => operation.kind === CONTENT_KIND.REGION)
    .map((operation) => operation.key);
  if (!before.size && !created.length) return;
  const written = await manager.find(Placement, {
    where: [
      ...(before.size ? [{ tenantId, compositionId, id: In([...before.keys()]), deletedAt: IsNull() }] : []),
      ...(created.length
        ? [{ tenantId, compositionId, kind: CONTENT_KIND.REGION, key: In(created), deletedAt: IsNull() }]
        : []),
    ],
  });
  for (const row of written) {
    const issue = regionCrowdIssue(before.get(row.id) ?? null, row);
    if (issue)
      throw new UnprocessableEntityException({
        code: issue.code,
        message: issue.message,
        path: `placements.${row.key}`,
      });
  }
}

export async function assertPopulationBindings(
  manager: EntityManager,
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
  tenantId: string,
  compositionId: string,
  dto: SaveCompositionUnitDto,
  writes: readonly RegionWrite[],
): Promise<void> {
  const written = writtenComponents(dto);
  const holding = (binding: { region: string }) =>
    writes.filter(({ after }) => after !== null && regionRuntimeKey(after) === binding.region);
  const brokenBefore = (binding: { region: string; module: string }) => {
    const was = holding(binding).map(({ before }) => before);
    return (
      was.length > 0 &&
      was.every(
        (region) =>
          populationBindingIssue({ region: regionRuntimeKey(region), module: binding.module }, [region]) !== null,
      )
    );
  };
  const reached = (await readNpcPages(manager, tenantId, compositionId, false)).flatMap(({ row, page }) =>
    page.nodes.flatMap((node) => {
      if (node.nodeType !== "population") return [];
      const binding = { region: String(node.config.region), module: String(node.config.module) };
      const pageWritten = written.has(row.id) || written.has(row.key);
      return pageWritten || holding(binding).length ? [{ page, binding, pageWritten }] : [];
    }),
  );
  if (!reached.length) return;
  const stored = await manager.find(Placement, {
    where: { tenantId, compositionId, kind: CONTENT_KIND.REGION, deletedAt: IsNull() },
  });
  const pages = await projectedPlacePages(manager, kinds, modules, tenantId, compositionId, false);
  const regions = [
    ...stored,
    ...pages.rows.filter((row) => row.kind === CONTENT_KIND.REGION),
    ...pages.unplacedRegions,
  ];
  const issues = reached.flatMap(({ page, binding, pageWritten }) => {
    const issue = populationBindingIssue(binding, regions);
    if (!issue || (!pageWritten && brokenBefore(binding))) return [];
    return [{ ...issue, path: `pages.${page.pageId}`, details: { pageId: page.pageId, ...binding } }];
  });
  const [firstIssue] = issues;
  if (firstIssue)
    throw new UnprocessableEntityException({
      code: firstIssue.code,
      message: firstIssue.message,
      diagnostics: issues,
    });
}
