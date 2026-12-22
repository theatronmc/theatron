import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import type {
  CreatePlacementInput,
  NpcPageBody,
  PlacementDetail,
  PlacementPickerItem,
  PlacementPickerPage,
  PlacementSummary,
  PlacePageBody,
  UpdatePlacementInput,
  UpdatePlacementMetadataInput,
} from "@apeyron-engineering/shared-types";
import {
  CONTENT_KIND,
  npcPlacementSubject,
  projectPlaceNodes,
  reboundPopulations,
} from "@apeyron-engineering/shared-types";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { NPC_IS_A_PAGE } from "engine/modules/authoring/domain/npc-page-rows.ts";
import { givenPlaceHoldings, type PlaceKeyHolding } from "engine/modules/authoring/domain/place-keys.ts";
import { populationRegionMoves, regionCrowdIssue } from "engine/modules/authoring/domain/region-population.ts";
import { ContentDefinitionRepository } from "engine/modules/authoring/database/repositories/content-definition.repository.ts";
import { CharacterPageRepository } from "engine/modules/authoring/database/repositories/character-page.repository.ts";
import { PlacementRepository } from "engine/modules/authoring/database/repositories/placement.repository.ts";
import { ServerCompositionRepository } from "engine/modules/authoring/database/repositories/server-composition.repository.ts";
import type { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
import { PlacementPageQueryDto } from "engine/modules/authoring/dtos/placement-page.dto.ts";
import { ReferenceDiagnosticService } from "./reference-diagnostic.service.ts";
import {
  LOCATION_PICKER_ID,
  PAGE_PLACEMENT_ID,
  decodePlacementPageCursor,
  encodePlacementPageCursor,
} from "./placement-page.cursor.ts";

/** A population's crowd lives on its page (Sprint 154e-3b): no Region write gives a module one. */
function refuseRegionCrowd(before: Placement | null, after: { key: string; body: Record<string, unknown> }): void {
  const issue = regionCrowdIssue(before, after);
  if (issue) throw new UnprocessableEntityException({ code: issue.code, message: issue.message });
}

/** What the location pickers page through placement rows. */
type RowPickerKind = "region" | "poi" | "spawn";

const POPULATION_MOVED_BY_MAP =
  "This Region hosts a Flow Book population: change its key, its Population modules or its existence from the map, which also updates the page.";

@Injectable()
export class PlacementService {
  constructor(
    private readonly placements: PlacementRepository,
    private readonly pages: CharacterPageRepository,
    private readonly compositions: ServerCompositionRepository,
    private readonly definitions: ContentDefinitionRepository,
    private readonly kinds: ContentKindRegistry,
    private readonly references: ReferenceDiagnosticService,
  ) {}

  async list(compositionId: string, includeDeleted = false): Promise<PlacementSummary[]> {
    await this.requireComposition(compositionId);
    const rows = await this.placements.findByComposition(compositionId, includeDeleted);
    return rows.map((row) => {
      this.assertStoredCompatible(row);
      return this.toSummary(row);
    });
  }

  /**
   * A location picker's slice: the stored rows' keyset slice, and the place pages beside them (Sprint
   * 155d), searched and filtered past the cursor as the rows are and merged into their order. The
   * places budget bounds the pages, so they are read whole.
   */
  async page(compositionId: string, query: PlacementPageQueryDto): Promise<PlacementPickerPage> {
    await this.requireComposition(compositionId);
    if ((query.kind && query.kinds) || (!query.kind && !query.kinds)) {
      throw new BadRequestException("Specify kind or kinds for the picker.");
    }
    // An NPC stands where its page's placement nodes put it (Sprint 154d), not in a placement row.
    if (query.kind === "npc") return this.npcPlacementPage(compositionId, query);
    const kinds: RowPickerKind[] = query.kind ? [query.kind] : query.kinds!;
    const after = decodePlacementPageCursor(query.cursor, LOCATION_PICKER_ID);
    const rows = await this.placements.findPageByComposition({
      compositionId,
      kinds,
      search: query.search || undefined,
      limit: query.limit,
      after,
    });
    rows.forEach((row) => this.assertStoredCompatible(row));
    const pages = (await this.pages.readPlaceIndex(compositionId)).flatMap(({ row, page }) =>
      placePickerItems(row.id, page, kinds),
    );
    const search = query.search?.toLowerCase();
    const items = [
      ...rows.map(rowPickerItem),
      ...pages.filter(
        (item) => (!search || item.label.toLowerCase().includes(search)) && (!after || pickerOrder(item, after) > 0),
      ),
    ].sort(pickerOrder);

    const selected = query.selectedKey
      ? await this.placements.findByCompositionKey(compositionId, query.selectedKey)
      : null;
    const selectedRow = selected && placementMatchesPickerKinds(selected, kinds) ? selected : null;
    if (selectedRow) this.assertStoredCompatible(selectedRow);

    const visible = items.slice(0, query.limit);
    const tail = visible.at(-1);
    return {
      items: visible,
      selectedItem: selectedRow
        ? rowPickerItem(selectedRow)
        : (pages.find((item) => item.key === query.selectedKey) ?? null),
      nextCursor:
        items.length > query.limit && tail
          ? encodePlacementPageCursor({ label: tail.label.toLowerCase(), id: tail.id })
          : null,
    };
  }

  async get(id: string): Promise<PlacementDetail> {
    const row = await this.getRow(id);
    this.assertStoredCompatible(row);
    return this.toDetail(row);
  }

  async create(compositionId: string, dto: CreatePlacementInput): Promise<PlacementDetail> {
    await this.requireComposition(compositionId);
    const spec = this.requireKindAndVersion(dto.kind, dto.schemaVersion);
    const existing = await this.placements.findByCompositionKey(compositionId, dto.key, true);
    if (existing) {
      throw new ConflictException(`A placement with key "${dto.key}" already exists in this Composition.`);
    }
    const definitionId = await this.resolveDefinition(dto.definitionId ?? null, dto.kind);
    const body = this.validatePlacementBody(dto.kind, dto.body);
    if (dto.kind === CONTENT_KIND.REGION) refuseRegionCrowd(null, { key: dto.key, body });

    const saved = await this.placements.createGivingPlaceKeys(
      compositionId,
      {
        scenarioDraftId: null,
        definitionId,
        kind: dto.kind,
        key: dto.key,
        label: dto.label,
        schemaVersion: spec.schemaVersion,
        body,
        authoringMetadata: dto.authoringMetadata ?? {},
        lockVersion: 1,
      },
      givenPlaceHoldings(null, { kind: dto.kind, key: dto.key, body }),
    );
    return this.toDetail(saved);
  }

  async update(id: string, dto: UpdatePlacementInput): Promise<PlacementDetail> {
    const current = await this.writableRow(id);
    const spec = this.requireKindAndVersion(current.kind, dto.schemaVersion);
    if (dto.body === undefined && dto.definitionId === undefined) {
      if (dto.label !== undefined) await this.placements.relabel(id, dto.label);
      return this.get(id);
    }

    const patch: Partial<Placement> = {};
    let given: PlaceKeyHolding[] = [];
    if (dto.label !== undefined) patch.label = dto.label;
    if (dto.definitionId !== undefined) {
      patch.definitionId = await this.resolveDefinition(dto.definitionId, current.kind);
    }
    if (dto.body !== undefined) {
      patch.body = this.validatePlacementBody(current.kind, dto.body);
      patch.schemaVersion = spec.schemaVersion;
      if (current.kind === CONTENT_KIND.REGION) refuseRegionCrowd(current, { key: current.key, body: patch.body });
      given = givenPlaceHoldings(current, { kind: current.kind, key: current.key, body: patch.body });
      await this.assertPopulationsKept(current, { key: current.key, body: patch.body });
    }

    const updated = await this.placements.updateSemantic(current, dto.expectedLockVersion, patch, given);
    if (!updated) {
      const stillExists = await this.placements.findById(id);
      if (!stillExists) throw new NotFoundException("Placement not found");
      throw new ConflictException(
        `The placement "${stillExists.label}" was updated by someone else. Reload and try again.`,
      );
    }
    return this.get(id);
  }

  async updateMetadata(id: string, dto: UpdatePlacementMetadataInput): Promise<PlacementDetail> {
    await this.writableRow(id);
    const affected = await this.placements.replaceAuthoringMetadata(id, dto.authoringMetadata);
    if (affected === 0) throw new NotFoundException("Placement not found");
    return this.get(id);
  }

  async delete(id: string): Promise<PlacementDetail> {
    const row = await this.getRow(id);
    if (!row.deletedAt) {
      await this.assertPopulationsKept(row, null);
      await this.placements.softDeleteById(id);
    }
    const deleted = await this.placements.findById(id, true);
    if (!deleted) throw new NotFoundException("Placement not found");
    return this.toDetail(deleted);
  }

  async restore(id: string): Promise<PlacementDetail> {
    const row = await this.placements.findById(id, true);
    if (!row) throw new NotFoundException("Placement not found");
    // A converted NPC's rows stay deleted: the NPC is its page, and restoring one would double it.
    if (row.kind === CONTENT_KIND.NPC) throw new BadRequestException(NPC_IS_A_PAGE);
    // A restored row takes its keys back: none else may hold them meanwhile.
    await this.placements.restore(row, row.deletedAt ? givenPlaceHoldings(null, row) : []);
    return this.get(id);
  }

  /**
   * The Quest NPC picker (Sprint 154d): every NPC page's placement nodes, keyed by the identity an
   * objective names, in the row pickers' order and searched and paged as they are. The NPC budget
   * bounds the pages, so they are read whole.
   */
  private async npcPlacementPage(compositionId: string, query: PlacementPageQueryDto): Promise<PlacementPickerPage> {
    const after = decodePlacementPageCursor(query.cursor, PAGE_PLACEMENT_ID);
    const { pages } = await this.pages.readIndex(compositionId);
    const items = pages.flatMap(({ row, page }) => npcPlacementItems(row.id, page)).sort(pickerOrder);
    const search = query.search?.toLowerCase();
    const matching = items.filter(
      (item) => (!search || item.label.toLowerCase().includes(search)) && (!after || pickerOrder(item, after) > 0),
    );
    const visible = matching.slice(0, query.limit);
    const tail = visible.at(-1);
    return {
      items: visible,
      selectedItem: query.selectedKey ? (items.find((item) => item.key === query.selectedKey) ?? null) : null,
      nextCursor:
        matching.length > query.limit && tail
          ? encodePlacementPageCursor({ label: tail.label.toLowerCase(), id: tail.id })
          : null,
    };
  }

  private async getRow(id: string): Promise<Placement> {
    const row = await this.placements.findById(id);
    if (!row) throw new NotFoundException("Placement not found");
    return row;
  }

  /**
   * A population page follows its Region through the save units, which rebind it in the same
   * transaction (Sprint 154e-3b). This route does not: it may not move a Region a population page
   * binds — its key, one of its population modules, or the Region itself. (No write gives a bound
   * module a crowd of its own: `refuseRegionCrowd`.)
   */
  private async assertPopulationsKept(
    before: Placement,
    after: { key: string; body: Record<string, unknown> } | null,
  ): Promise<void> {
    if (before.kind !== CONTENT_KIND.REGION || !before.compositionId) return;
    const { pages } = await this.pages.readIndex(before.compositionId);
    const moves = populationRegionMoves([{ before, after }]);
    if (moves.size && pages.some(({ page }) => reboundPopulations(page, moves) !== page))
      throw new BadRequestException(POPULATION_MOVED_BY_MAP);
  }

  /** A placement an API write may change: never a legacy NPC row (Sprint 154d). */
  private async writableRow(id: string): Promise<Placement> {
    const row = await this.getRow(id);
    if (row.kind === CONTENT_KIND.NPC) throw new BadRequestException(NPC_IS_A_PAGE);
    return row;
  }

  private async requireComposition(id: string): Promise<void> {
    const composition = await this.compositions.findById(id);
    if (!composition) throw new NotFoundException("Composition not found");
  }

  private async resolveDefinition(id: string | null, kind: string): Promise<string | null> {
    if (!id) return null;
    const definition = await this.definitions.findById(id);
    if (!definition) throw new NotFoundException("Definition not found");
    if (definition.kind !== kind) {
      throw new BadRequestException(
        `The Definition "${definition.label}" is of type "${definition.kind}", not "${kind}".`,
      );
    }
    return definition.id;
  }

  private requireKindAndVersion(kind: string, requestedVersion?: number): { schemaVersion: number } {
    if (!this.kinds.has(kind)) {
      throw new BadRequestException(
        `Placement type "${kind}" is not available. Available types: ${this.kinds.names().join(", ")}.`,
      );
    }
    const spec = this.kinds.get(kind);
    this.kinds.assertOwner(kind, "placement");
    if (requestedVersion !== undefined && requestedVersion !== spec.schemaVersion) {
      throw new BadRequestException(
        `Version ${requestedVersion} is not supported for "${kind}". Available version: ${spec.schemaVersion}.`,
      );
    }
    return spec;
  }

  private assertStoredCompatible(row: Placement): void {
    if (!this.kinds.has(row.kind)) {
      throw new BadRequestException(
        `The placement "${row.label}" uses a type that is no longer available: "${row.kind}".`,
      );
    }
    const spec = this.kinds.get(row.kind);
    if (row.schemaVersion !== spec.schemaVersion) {
      throw new BadRequestException(
        `The placement "${row.label}" has an unsupported saved version (${row.schemaVersion}). Available version: ${spec.schemaVersion}.`,
      );
    }
  }

  private validatePlacementBody(kind: string, body: unknown): Record<string, unknown> {
    if (kind === CONTENT_KIND.NPC) throw new BadRequestException(NPC_IS_A_PAGE);
    return this.kinds.validate(kind, body);
  }

  private toSummary(row: Placement): PlacementSummary {
    return {
      id: row.id,
      compositionId: row.compositionId,
      scenarioDraftId: row.scenarioDraftId,
      definitionId: row.definitionId,
      kind: row.kind,
      key: row.key,
      label: row.label,
      schemaVersion: row.schemaVersion,
      lockVersion: row.lockVersion,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toDetail(row: Placement): Promise<PlacementDetail> {
    return {
      ...this.toSummary(row),
      body: row.body,
      authoringMetadata: row.authoringMetadata,
      diagnostics: await this.references.forBody(
        this.kinds,
        {
          resource: "placement",
          kind: row.kind,
          key: row.key,
          label: row.label,
        },
        row.body,
      ),
    };
  }
}

function rowPickerItem(row: Placement): PlacementPickerItem {
  return {
    id: row.id,
    key: row.key,
    kind: row.kind as PlacementPickerItem["kind"],
    label: row.label,
    ...(row.kind === "world-point" && (row.body.kind === "poi" || row.body.kind === "spawn")
      ? { semanticKind: row.body.kind }
      : {}),
  };
}

/**
 * An NPC page's placement nodes as picker items, each keyed as publication resolves an `interact-npc`
 * objective — the placement row key capture projects, its `resourceKey` else its `key` — and wearing
 * its character's face.
 */
function npcPlacementItems(componentId: string, page: NpcPageBody): PlacementPickerItem[] {
  return page.nodes.flatMap((node) => {
    const { key, resourceKey, label } = node.config as { key?: unknown; resourceKey?: unknown; label?: unknown };
    const rowKey = resourceKey ?? key;
    if (node.nodeType !== "placement" || typeof rowKey !== "string" || typeof label !== "string") return [];
    const npcPreview = npcPickerPreview(record(npcPlacementSubject(page, node.id)?.config.definition));
    return [
      {
        id: `${componentId}/${node.id}`,
        key: rowKey,
        kind: "npc" as const,
        label,
        ...(npcPreview ? { npcPreview } : {}),
      },
    ];
  });
}

/**
 * A place page as location picker items (Sprint 155d): the row it stands for when its kind is picked,
 * keyed by its row key as a stored row is, and identified by its page row's and its character's ids. A
 * area-less Region stands for no row, so nothing is picked on it.
 */
function placePickerItems(
  componentId: string,
  page: PlacePageBody,
  kinds: readonly RowPickerKind[],
): PlacementPickerItem[] {
  const projection = projectPlaceNodes([page]);
  if (!projection.ok) return [];
  return projection.rows.flatMap((row) => {
    const semanticKind = row.kind === CONTENT_KIND.WORLD_POINT ? (row.body.kind as "poi" | "spawn") : undefined;
    if (!kinds.includes(semanticKind ?? "region")) return [];
    return [
      {
        id: `${componentId}/${row.subjectNodeId}`,
        key: row.key,
        kind: row.kind,
        label: row.label,
        ...(semanticKind ? { semanticKind } : {}),
      },
    ];
  });
}

/** The pickers' order: lower-cased label, then id, both by code point, as the rows' query orders them. */
function pickerOrder(a: { label: string; id: string }, b: { label: string; id: string }): number {
  const labelA = a.label.toLowerCase();
  const labelB = b.label.toLowerCase();
  if (labelA !== labelB) return labelA < labelB ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function placementMatchesPickerKinds(placement: Placement, kinds: readonly RowPickerKind[]): boolean {
  if (placement.kind === "region") return kinds.includes("region");
  return (
    placement.kind === "world-point" &&
    ((kinds.includes("poi") && placement.body.kind === "poi") ||
      (kinds.includes("spawn") && placement.body.kind === "spawn"))
  );
}

function npcPickerPreview(body: Record<string, unknown> | undefined): PlacementPickerItem["npcPreview"] {
  const properties = record(body?.properties);
  const preset = record(properties?.["theatron:npc.skin.preset"]);
  const presetValue = record(preset?.value);
  if (preset?.type === "object" && typeof presetValue?.key === "string") {
    return { type: "preset", presetKey: presetValue.key };
  }
  const account = record(properties?.["theatron:npc.skin.account"]);
  if (account?.type === "text" && typeof account.value === "string" && account.value.trim()) {
    return { type: "mojang-account", username: account.value };
  }
  return undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
