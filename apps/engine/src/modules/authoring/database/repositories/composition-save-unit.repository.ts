import { SavedVariableUsageRepository } from "./saved-variable-usage.repository.ts";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";
import { DataSource, In, IsNull, type EntityManager, type EntityTarget, type FindOptionsWhere } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import {
  classifyFlowQuests,
  projectFlowQuests,
  questAdvancedTransitions,
  isQuestRewardNode,
  projectQuestRewardChain,
  generatedObjectiveVariable,
  isQuestObjectiveNode,
  objectiveRuntimeFields,
  CONTENT_KIND,
  inspectFlowBookGraph,
  npcPageName,
  type FlowBookBody,
  type BookPageBody,
  type CompositionSaveUnitResult,
  type FlowPageBody,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "engine/modules/tenancy";
import { isMapPageUpdate } from "engine/modules/authoring/domain/map-page-update.ts";
import { unavailableBehaviourIssues } from "engine/modules/authoring/domain/place-page-rows.ts";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
import { lockAuthoringComposition } from "./authoring-composition-lock.ts";
import {
  advancedKeys,
  assertConversationUnopened,
  assertFlowBookIntegrity,
  flowBookPageIds,
  flowPageRowId,
  readPlacePages,
} from "./flow-book-state.ts";
import { assertPlaceKeysUnique, placeKeysBefore } from "./place-key-guard.ts";
import {
  applyRegionBehaviorMetadata,
  applyRegionBehaviorsPatch,
  isRegionBehaviorMetadataUpdate,
  validateRegionEventFlow,
} from "./region-behaviors-patch.ts";
import {
  assertPopulationBindings,
  assertRegionCrowds,
  placementsBefore,
  rebindPopulationPages,
  regionWrites,
  touchedRegions,
  writtenComponents,
} from "./region-population-guards.ts";

import type {
  AuthoringSaveUnitType,
  SaveCompositionUnitDto,
  SaveCompositionUnitOptions,
} from "engine/modules/authoring/dtos/composition-save-unit.dto.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

type ComponentUpdate = SaveCompositionUnitDto["updateComponents"][number];
type FlowPageNode = FlowPageBody["nodes"][number];

interface GeneratedNameTracking {
  auxiliary: Set<string>;
  allowedLabels: Map<string, string>;
  renamed: Map<string, string>;
}

interface SaveUnitRows {
  changedRows: number;
  components: CompositionComponent[];
  componentsById: Map<string, CompositionComponent>;
  placementsById: Map<string, Placement>;
}

interface NodeCommandScope {
  pageIds: readonly string[];
  createdPageIds: readonly string[];
  createBook: boolean;
  bookEdit: boolean;
  deletedPageIds: readonly string[];
}

@Injectable()
export class CompositionSaveUnitRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
    private readonly kinds: ContentKindRegistry,
    private readonly modules: ModuleRegistry,
    private readonly savedVariableUsages: SavedVariableUsageRepository,
  ) {}

  /** Deletes a component others may still use — a Story variable, a dialogue an NPC page opens — refused while they do. */
  async deleteReferencedComponent(compositionId: string, id: string): Promise<void> {
    const tenantId = this.tenantContext.requireTenantId();
    await this.dataSource.transaction(async (manager) => {
      await lockAuthoringComposition(manager, tenantId, compositionId);
      const row = await manager.findOne(CompositionComponent, {
        where: {
          id,
          tenantId,
          compositionId,
          kind: In([CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE, CONTENT_KIND.GLOBAL_FLOW]),
          deletedAt: IsNull(),
        },
      });
      if (!row) throw new NotFoundException("Component not found");
      await this.assertComponentUnreferenced(manager, tenantId, compositionId, row);
      await manager.softDelete(CompositionComponent, { id, tenantId, compositionId });
    });
  }

  private async assertComponentUnreferenced(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    row: CompositionComponent,
  ): Promise<void> {
    await this.assertVariableUnreferenced(manager, tenantId, compositionId, row);
    await assertConversationUnopened(manager, tenantId, compositionId, row);
  }

  private async assertVariableUnreferenced(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    row: CompositionComponent,
  ): Promise<void> {
    if (row.kind !== CONTENT_KIND.VARIABLE && row.kind !== CONTENT_KIND.EXTERNAL_VALUE) return;
    const rows = await manager.find(CompositionComponent, {
      where: {
        tenantId,
        compositionId,
        kind: In([CONTENT_KIND.FLOW_BOOK, CONTENT_KIND.FLOW_PAGE]),
        deletedAt: IsNull(),
      },
    });
    const book = rows.find((entry) => entry.kind === CONTENT_KIND.FLOW_BOOK);
    const graph = inspectFlowBookGraph(
      (book?.body as FlowBookBody) ?? { schemaVersion: 1, chapters: [], pages: [] },
      rows
        .filter((entry) => entry.kind === CONTENT_KIND.FLOW_PAGE)
        .map((entry) => this.kinds.projectStored(entry.kind, entry.schemaVersion, entry.body).body as FlowPageBody),
    );
    if (graph.diagnostics.some((issue) => issue.code === "flow-book.graph-limit-exceeded"))
      throw new ConflictException("Fix the Flow Book limits before deleting variables.");
    const usages = [
      ...graph.variableUsages,
      ...(await this.savedVariableUsages.outsideBook(compositionId, manager)),
    ].filter((usage) => usage.variableKey === row.key);
    if (usages.length)
      throw new ConflictException({
        code: "flow-book.variable-referenced",
        message: "The variable is used by saved nodes. Fix and save the listed usages first.",
        variableKey: row.key,
        usages,
      });
  }

  async save(
    compositionId: string,
    dto: SaveCompositionUnitDto,
    options: SaveCompositionUnitOptions = {},
  ): Promise<CompositionSaveUnitResult> {
    const tenantId = this.tenantContext.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      await lockAuthoringComposition(manager, tenantId, compositionId);
      return this.saveLocked(manager, tenantId, compositionId, dto, options);
    });
  }

  /** Repository collaborators must acquire lockAuthoringComposition in this transaction first. */
  async saveLocked(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    dto: SaveCompositionUnitDto,
    options: SaveCompositionUnitOptions = {},
  ): Promise<CompositionSaveUnitResult> {
    if (dto.unit.type === "flow-page" && dto.expectedFlowBookLockVersion !== undefined) {
      await this.assertExpectedFlowBookLockVersion(manager, tenantId, compositionId, dto.expectedFlowBookLockVersion);
    }

    // A map save's component updates are character pages — NPCs' (Sprint 154d), places' (155c) — so
    // the book's checks run for them too.
    const flowMutation =
      dto.unit.type === "quest-flow" ||
      dto.unit.type === "flow-book" ||
      dto.unit.type === "flow-page" ||
      dto.unit.type === "flow-node-move" ||
      (dto.unit.type === "map" && dto.updateComponents.length > 0);
    const previousPages = flowMutation
      ? await manager.find(CompositionComponent, {
          where: { tenantId, compositionId, kind: CONTENT_KIND.FLOW_PAGE, deletedAt: IsNull() },
        })
      : [];
    const previousBook = await manager.findOne(CompositionComponent, {
      where: { tenantId, compositionId, kind: CONTENT_KIND.FLOW_BOOK, deletedAt: IsNull() },
    });
    const namingAuxiliaryIds = flowMutation
      ? this.assertGeneratedPageNaming(dto, previousPages, previousBook, options.nodeCommandBookEdit)
      : new Set<string>();
    await this.assertSingleSemanticUnit(
      manager,
      tenantId,
      compositionId,
      { ...dto, updateComponents: dto.updateComponents.filter((operation) => !namingAuxiliaryIds.has(operation.id)) },
      options.nodeCommandPageIds,
      options.nodeCommandCreatedPageIds,
      options.nodeCommandCreateBook,
      options.nodeCommandBookEdit,
      options.nodeCommandDeletedPageIds,
    );
    if (!flowMutation && dto.questTransitions?.length) this.invalidUnit("Quest confirmation");
    this.assertReservedBookMetadata(dto, previousBook);
    if (dto.unit.type === "quest-flow") {
      const current = classifyFlowQuests(previousPages.map((page) => page.body as FlowPageBody)).find(
        (quest) => quest.questKey === dto.unit.resourceKey,
      );
      if (advancedKeys(previousBook).includes(dto.unit.resourceKey!) || current?.status === "advanced")
        throw new BadRequestException("This Quest is advanced. Continue in the Flow.");
    }

    const createdComponents: CompositionSaveUnitResult["createdComponents"] = [];
    for (const operation of dto.createComponents) {
      const created = await this.createComponent(manager, tenantId, compositionId, operation);
      createdComponents.push({ id: created.id, key: created.key, kind: created.kind });
    }
    for (const operation of dto.updateComponents) {
      await this.updateComponent(manager, tenantId, compositionId, operation);
    }
    for (const operation of dto.deleteComponents) {
      const row = await manager.findOne(CompositionComponent, {
        where: { id: operation.id, tenantId, compositionId, deletedAt: IsNull() },
      });
      if (row) await this.assertComponentUnreferenced(manager, tenantId, compositionId, row);
      await this.deleteRow(manager, CompositionComponent, tenantId, compositionId, operation);
    }
    // What this save's placements and pages held before it: the Regions it may move, for their
    // population pages (Sprint 154e-3b; Region pages 155c), and the place keys it may give (155c).
    const placements = await placementsBefore(manager, tenantId, compositionId, dto);
    const regionsBefore = touchedRegions(placements, previousPages, dto);
    const placeKeys = placeKeysBefore(placements, previousPages, dto);
    for (const operation of dto.createPlacements) {
      await this.createPlacement(manager, tenantId, compositionId, operation);
    }
    for (const operation of dto.updatePlacements) {
      await this.updatePlacement(manager, tenantId, compositionId, operation, dto.unit.type);
    }
    for (const operation of dto.deletePlacements) {
      await this.deleteRow(manager, Placement, tenantId, compositionId, operation);
    }

    const regions = await regionWrites(manager, tenantId, compositionId, regionsBefore);
    const reboundPages = await rebindPopulationPages(
      manager,
      this.kinds,
      this.modules,
      tenantId,
      compositionId,
      regions,
    );
    await assertRegionCrowds(manager, tenantId, compositionId, dto, regionsBefore.rows);
    if (flowMutation)
      await this.assertPlacePageBehavioursAvailable(manager, tenantId, compositionId, dto, previousPages);
    if (flowMutation || regions.length)
      await assertPopulationBindings(manager, this.kinds, this.modules, tenantId, compositionId, dto, regions);
    const cleanedContextResources = await this.deleteUnreferencedContextResources(manager, tenantId, compositionId);

    let advancedRows = 0;
    if (flowMutation) {
      await this.assertFlowBookMembership(
        manager,
        tenantId,
        compositionId,
        previousPages,
        options.validateFlowReferences === true,
      );
      advancedRows = await this.applyQuestTransitions(
        manager,
        tenantId,
        compositionId,
        dto,
        previousPages,
        previousBook,
        options,
      );
    }
    // After the book's checks, which report two pages sharing a key on both pages.
    await assertPlaceKeysUnique(manager, tenantId, compositionId, dto, placeKeys);

    return {
      saved: true,
      changedRows:
        dto.createComponents.length +
        dto.updateComponents.length +
        dto.deleteComponents.length +
        dto.createPlacements.length +
        dto.updatePlacements.length +
        dto.deletePlacements.length +
        cleanedContextResources +
        advancedRows +
        reboundPages,
      createdComponents,
    };
  }

  /**
   * The place pages a save writes add or edit no Region Behaviour its registry keeps from authoring
   * (Sprint 155b), as the `region-behaviors` unit refuses one on a stored Region: a Behaviour the page
   * held before, identical, stays. Capture publishes what stands.
   */
  private async assertPlacePageBehavioursAvailable(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    dto: SaveCompositionUnitDto,
    previousPages: CompositionComponent[],
  ): Promise<void> {
    const written = writtenComponents(dto);
    if (!written.size) return;
    const previous = new Map(previousPages.map((row) => [row.id, row.body as BookPageBody]));
    const issues = (await readPlacePages(manager, tenantId, compositionId, false))
      .filter(({ row }) => written.has(row.id) || written.has(row.key))
      .flatMap(({ row, page }) => unavailableBehaviourIssues(page, previous.get(row.id), this.modules));
    const [firstIssue] = issues;
    if (firstIssue)
      throw new UnprocessableEntityException({
        code: firstIssue.code,
        message: firstIssue.message,
        diagnostics: issues,
      });
  }

  /**
   * A map save's component updates move characters on their pages: NPCs (Sprint 154d), Regions'
   * areas, Points and Spawns (155c). A stale one is a conflict to reload, a malformed body is its
   * kind's to refuse, and the edit must be one the map may make.
   */
  private assertMapPageUpdates(dto: SaveCompositionUnitDto, componentsById: Map<string, CompositionComponent>): void {
    for (const operation of dto.updateComponents) {
      const row = componentsById.get(operation.id);
      if (row?.kind !== CONTENT_KIND.FLOW_PAGE || operation.body === undefined) this.invalidUnit("map");
      if (row.lockVersion !== operation.expectedLockVersion) this.conflict(row.label, row.lockVersion, row.key);
      const next = this.kinds.validate(CONTENT_KIND.FLOW_PAGE, operation.body) as BookPageBody;
      const stored = this.kinds.projectStored(row.kind, row.schemaVersion, row.body).body as BookPageBody;
      if (
        !isMapPageUpdate(
          { body: stored, label: row.label, authoringMetadata: row.authoringMetadata },
          { body: next, label: operation.label, authoringMetadata: operation.authoringMetadata },
        )
      )
        this.invalidUnit("map");
    }
  }

  private assertReservedBookMetadata(dto: SaveCompositionUnitDto, previousBook: CompositionComponent | null): void {
    const forgedCreate = dto.createComponents.some(
      (row) => row.kind === CONTENT_KIND.FLOW_BOOK && row.authoringMetadata?.advancedQuestKeys !== undefined,
    );
    const forgedUpdate = dto.updateComponents.some(
      (operation) =>
        operation.id === previousBook?.id &&
        operation.authoringMetadata !== undefined &&
        !isDeepStrictEqual(
          operation.authoringMetadata.advancedQuestKeys,
          previousBook.authoringMetadata.advancedQuestKeys,
        ),
    );
    if (forgedCreate || forgedUpdate)
      throw new UnprocessableEntityException({
        code: "flow-book.advanced-metadata-readonly",
        message: "Advanced mode is managed by the confirmed save and cannot be changed in the metadata.",
      });
  }

  /** Optional extra writes may only synchronize explicitly generated Page names. */
  private assertGeneratedPageNaming(
    dto: SaveCompositionUnitDto,
    pages: CompositionComponent[],
    book: CompositionComponent | null,
    nodeCommandBookEdit = false,
  ): Set<string> {
    const tracking: GeneratedNameTracking = {
      auxiliary: new Set<string>(),
      allowedLabels: new Map<string, string>(),
      renamed: new Map<string, string>(),
    };
    this.assertGeneratedCreatesFollowTheirName(dto);
    if (dto.unit.type === "flow-book" && book) this.assertBookKeepsGeneratedLabels(dto, pages, book);
    for (const operation of dto.updateComponents) {
      const current = pages.find((page) => page.id === operation.id);
      if (!current) continue;
      if (nodeCommandBookEdit && operation.authoringMetadata?.generatedName === false) continue;
      this.trackGeneratedUpdate(dto, pages, operation, current, tracking);
    }
    if (tracking.renamed.size) this.assertRenamedBookUpdate(dto, book, nodeCommandBookEdit, tracking);
    this.assertPageLabelChangesAllowed(dto, pages, nodeCommandBookEdit, tracking.allowedLabels);
    this.assertAuxiliaryLocks(dto, pages, book, tracking.auxiliary);
    return tracking.auxiliary;
  }

  private assertGeneratedCreatesFollowTheirName(dto: SaveCompositionUnitDto): void {
    for (const operation of dto.createComponents.filter(
      (row) => row.kind === CONTENT_KIND.FLOW_PAGE && row.authoringMetadata?.generatedName === true,
    )) {
      const body = operation.body as FlowPageBody;
      const quest = body.nodes?.find(
        (node) => node.nodeType === "quest" && node.id === operation.authoringMetadata!.questNodeId,
      );
      const name =
        (Array.isArray(body.nodes) ? npcPageName(body) : null) ??
        (quest ? String(quest.config.title).trim() || "New Quest" : null);
      if (name === null || operation.label !== name) this.invalidUnit("page name origin");
    }
  }

  private assertBookKeepsGeneratedLabels(
    dto: SaveCompositionUnitDto,
    pages: CompositionComponent[],
    book: CompositionComponent,
  ): void {
    const changedBook = dto.updateComponents.find((entry) => entry.id === book.id)?.body as FlowBookBody | undefined;
    if (!Array.isArray(changedBook?.pages)) return;
    for (const page of pages.filter((page) => page.authoringMetadata.generatedName === true)) {
      const before = (book.body as FlowBookBody).pages.find((entry) => entry.id === page.body.pageId);
      const after = changedBook.pages.find((entry) => entry.id === page.body.pageId);
      if (
        before &&
        after &&
        before.label !== after.label &&
        !dto.updateComponents.some((entry) => entry.id === page.id && entry.authoringMetadata?.generatedName === false)
      )
        this.invalidUnit("generated page rename");
    }
  }

  private trackGeneratedUpdate(
    dto: SaveCompositionUnitDto,
    pages: CompositionComponent[],
    operation: ComponentUpdate,
    current: CompositionComponent,
    tracking: GeneratedNameTracking,
  ): void {
    if (
      operation.authoringMetadata &&
      dto.unit.type !== "flow-book" &&
      (operation.authoringMetadata.generatedName !== current.authoringMetadata.generatedName ||
        operation.authoringMetadata.questNodeId !== current.authoringMetadata.questNodeId)
    )
      this.invalidUnit("page name origin");
    if (!operation.body || !Array.isArray(operation.body.nodes)) return;
    const npcName =
      current.authoringMetadata.generatedName === true ? npcPageName(operation.body as FlowPageBody) : null;
    if (npcName !== null && npcName !== npcPageName(current.body as FlowPageBody)) {
      tracking.allowedLabels.set(current.id, npcName);
      tracking.renamed.set(String(current.body.pageId), npcName);
      if (operation.label !== npcName) this.invalidUnit("generated page name");
    }
    for (const node of (operation.body as FlowPageBody).nodes.filter((node) => node.nodeType === "quest"))
      this.trackQuestTitleChange(dto, pages, node, tracking);
  }

  private trackQuestTitleChange(
    dto: SaveCompositionUnitDto,
    pages: CompositionComponent[],
    node: FlowPageNode,
    tracking: GeneratedNameTracking,
  ): void {
    const previous = pages
      .flatMap((page) => (page.body as FlowPageBody).nodes)
      .find((entry) => entry.id === node.id && entry.nodeType === "quest");
    if (!previous || previous.config.title === node.config.title) return;
    const generatedPage = pages.find(
      (page) => page.authoringMetadata.generatedName === true && page.authoringMetadata.questNodeId === node.id,
    );
    if (!generatedPage) return;
    const label = String(node.config.title).trim() || "New Quest";
    tracking.allowedLabels.set(generatedPage.id, label);
    tracking.renamed.set(String(generatedPage.body.pageId), label);
    const pageUpdate = dto.updateComponents.find((entry) => entry.id === generatedPage.id);
    if (
      !pageUpdate ||
      pageUpdate.label !== label ||
      (pageUpdate.authoringMetadata &&
        !isDeepStrictEqual(pageUpdate.authoringMetadata, generatedPage.authoringMetadata))
    )
      this.invalidUnit("generated page name");
    if (pageUpdate.body === undefined || isDeepStrictEqual(pageUpdate.body, generatedPage.body))
      tracking.auxiliary.add(generatedPage.id);
  }

  private assertRenamedBookUpdate(
    dto: SaveCompositionUnitDto,
    book: CompositionComponent | null,
    nodeCommandBookEdit: boolean,
    tracking: GeneratedNameTracking,
  ): void {
    const bookUpdate = dto.updateComponents.find((entry) => entry.id === book?.id);
    const expected = book && {
      ...book.body,
      pages: (book.body as FlowBookBody).pages.map((page) =>
        tracking.renamed.has(page.id) ? { ...page, label: tracking.renamed.get(page.id)! } : page,
      ),
    };
    const comparableBook = comparableBookWithoutNewPages(dto, bookUpdate);
    if (
      !book ||
      !bookUpdate ||
      !(nodeCommandBookEdit
        ? bookHasRenamedLabels(bookUpdate, tracking.renamed)
        : isDeepStrictEqual(comparableBook, expected)) ||
      (bookUpdate.label !== undefined && bookUpdate.label !== book.label) ||
      (bookUpdate.authoringMetadata !== undefined &&
        !isDeepStrictEqual(bookUpdate.authoringMetadata, book.authoringMetadata))
    )
      this.invalidUnit("generated page name");
    if (!nodeCommandBookEdit) tracking.auxiliary.add(book.id);
  }

  private assertPageLabelChangesAllowed(
    dto: SaveCompositionUnitDto,
    pages: CompositionComponent[],
    nodeCommandBookEdit: boolean,
    allowedLabels: ReadonlyMap<string, string>,
  ): void {
    for (const operation of dto.updateComponents) {
      const current = pages.find((page) => page.id === operation.id);
      if (
        !current ||
        dto.unit.type === "flow-book" ||
        (nodeCommandBookEdit && operation.authoringMetadata?.generatedName === false)
      )
        continue;
      const changedLabel = operation.label !== undefined && operation.label !== current.label;
      const generated = current.authoringMetadata.generatedName === true;
      if (
        changedLabel &&
        allowedLabels.get(current.id) !== operation.label &&
        (dto.unit.type !== "flow-page" || generated)
      )
        this.invalidUnit("page name");
    }
  }

  private assertAuxiliaryLocks(
    dto: SaveCompositionUnitDto,
    pages: CompositionComponent[],
    book: CompositionComponent | null,
    auxiliary: ReadonlySet<string>,
  ): void {
    // Auxiliary rows still carry the same public optimistic lock as ordinary writes.
    for (const id of auxiliary) {
      const row = id === book?.id ? book : pages.find((page) => page.id === id)!;
      const operation = dto.updateComponents.find((entry) => entry.id === id)!;
      if (row.lockVersion !== operation.expectedLockVersion) this.conflict(row.label, row.lockVersion, row.key);
    }
  }

  private async applyQuestTransitions(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    dto: SaveCompositionUnitDto,
    previousPages: CompositionComponent[],
    previousBook: CompositionComponent | null,
    options: SaveCompositionUnitOptions,
  ): Promise<number> {
    const pages = await manager.find(CompositionComponent, {
      where: { tenantId, compositionId, kind: CONTENT_KIND.FLOW_PAGE, deletedAt: IsNull() },
    });
    const impacts = questAdvancedTransitions(
      previousPages.map((page) => page.body as FlowPageBody),
      pages.map((page) => page.body as FlowPageBody),
      advancedKeys(previousBook),
    );
    const confirmations = dto.questTransitions ?? [];
    for (const confirmation of confirmations) {
      if (confirmation.expectedBookLockVersion !== (previousBook?.lockVersion ?? 0))
        this.conflict(previousBook?.label ?? "Flow Book", previousBook?.lockVersion ?? 0, "server:flow-book");
      const rootPage = previousPages.find((page) => page.body.pageId === confirmation.rootPageId);
      if (confirmation.expectedRootLockVersion !== (rootPage?.lockVersion ?? 0))
        this.conflict(
          rootPage?.label ?? "Quest page",
          rootPage?.lockVersion ?? 0,
          `flow-page:${confirmation.rootPageId}`,
        );
    }
    const touchedPages = options.advancedMcpQuests
      ? pages.filter(
          (page) =>
            dto.createComponents.some((entry) => entry.kind === CONTENT_KIND.FLOW_PAGE && entry.key === page.key) ||
            dto.updateComponents.some((entry) => entry.id === page.id),
        )
      : [];
    const keys = [
      ...new Set([
        ...advancedKeys(previousBook),
        ...impacts.map((impact) => impact.questKey),
        ...classifyFlowQuests(touchedPages.map((page) => page.body as FlowPageBody)).map((quest) => quest.questKey),
      ]),
    ].sort(compareCodeUnits);
    if (!impacts.length && keys.every((key) => advancedKeys(previousBook).includes(key))) return 0;
    const book = await manager.findOneOrFail(CompositionComponent, {
      where: { tenantId, compositionId, kind: CONTENT_KIND.FLOW_BOOK, deletedAt: IsNull() },
    });
    const alreadyWritten =
      dto.updateComponents.some((entry) => entry.id === book.id) ||
      dto.createComponents.some((entry) => entry.kind === CONTENT_KIND.FLOW_BOOK);
    await manager.update(
      CompositionComponent,
      { id: book.id, tenantId, compositionId },
      {
        authoringMetadata: { ...book.authoringMetadata, advancedQuestKeys: keys },
        ...(!alreadyWritten ? { lockVersion: () => '"lock_version" + 1' } : {}),
      },
    );
    return alreadyWritten ? 0 : 1;
  }

  /** Runs inside the locked Save Unit transaction so a stale loser can never delete a winner's reference. */
  private async deleteUnreferencedContextResources(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
  ): Promise<number> {
    const components = await manager.find(CompositionComponent, {
      where: { tenantId, compositionId, deletedAt: IsNull() },
    });
    const placements = await manager.find(Placement, {
      where: { tenantId, compositionId, deletedAt: IsNull() },
    });
    const candidates = components.filter(
      (component) =>
        (component.kind === CONTENT_KIND.VARIABLE || component.kind === CONTENT_KIND.EXTERNAL_VALUE) &&
        component.authoringMetadata.contextCreated === true,
    );
    if (candidates.length === 0) return 0;
    const referenced = new Set<string>();
    const collect = (value: unknown): void => {
      if (typeof value === "string") {
        referenced.add(value);
        return;
      }
      if (Array.isArray(value)) {
        value.forEach(collect);
        return;
      }
      if (value && typeof value === "object") Object.values(value as Record<string, unknown>).forEach(collect);
    };
    components.filter((component) => !candidates.includes(component)).forEach((component) => collect(component.body));
    placements.forEach((placement) => collect(placement.body));
    const orphanIds = candidates.filter((component) => !referenced.has(component.key)).map((component) => component.id);
    if (orphanIds.length === 0) return 0;
    for (const row of candidates.filter((entry) => orphanIds.includes(entry.id)))
      await this.assertVariableUnreferenced(manager, tenantId, compositionId, row);
    await manager.update(
      CompositionComponent,
      { id: In(orphanIds), tenantId, compositionId, deletedAt: IsNull() },
      { deletedAt: new Date() },
    );
    return orphanIds.length;
  }

  /** Checked before mutations while the composition transaction fence is held. */
  private async assertExpectedFlowBookLockVersion(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    expectedLockVersion: number,
  ): Promise<void> {
    const book = await manager.findOne(CompositionComponent, {
      where: {
        tenantId,
        compositionId,
        kind: CONTENT_KIND.FLOW_BOOK,
        key: "server:flow-book",
        deletedAt: IsNull(),
      },
      lock: { mode: "pessimistic_write" },
    });
    if (!book || book.lockVersion !== expectedLockVersion) {
      this.conflict(book?.label ?? "Flow Book", book?.lockVersion ?? 0, "server:flow-book");
    }
  }

  /** Checked after mutations but before commit, so a failed bootstrap rolls back both rows. */
  private async assertFlowBookMembership(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    previousPages: CompositionComponent[],
    validateFlowReferences: boolean,
  ): Promise<void> {
    const state = await assertFlowBookIntegrity(
      manager,
      this.kinds,
      this.modules,
      tenantId,
      compositionId,
      validateFlowReferences,
    );
    if (!state) return;
    const { pages, graph } = state;
    const previousQuests = previousPages.flatMap((page) =>
      (page.body as FlowPageBody).nodes.filter((node) => node.nodeType === "quest"),
    );
    const previousById = new Map(previousQuests.map((node) => [node.id, node]));
    const previousByKey = new Map(previousQuests.map((node) => [node.config.questKey, node]));
    const previousObjectives = new Map(
      previousPages.flatMap((page) =>
        (page.body as FlowPageBody).nodes
          .filter((node) => isQuestObjectiveNode(node.nodeType))
          .map((node) => [node.id, node] as const),
      ),
    );
    const previousRewards = new Map(
      previousPages.flatMap((page) =>
        (page.body as FlowPageBody).nodes
          .filter((node) => isQuestRewardNode(node.nodeType))
          .map((node) => [node.id, node] as const),
      ),
    );
    const previousObjectiveIdentities = new Map(
      [...previousObjectives.values()].map((node) => [`${node.config.questRef}\0${node.config.key}`, node]),
    );
    for (const page of pages) {
      for (const node of (page.body as FlowPageBody).nodes.filter((node) => isQuestRewardNode(node.nodeType))) {
        const previous = previousRewards.get(node.id);
        if (previous && previous.config.key !== node.config.key)
          throw new UnprocessableEntityException({
            code: "flow-book.reward-identity-immutable",
            message: "A saved reward's key is fixed.",
            diagnostics: [
              {
                code: "flow-book.reward-identity-immutable",
                path: `pages.${(page.body as FlowPageBody).pageId}.nodes.${node.id}.config.key`,
                message: "The reward key cannot change.",
              },
            ],
          });
      }
      for (const node of (page.body as FlowPageBody).nodes.filter((node) => isQuestObjectiveNode(node.nodeType))) {
        const previous =
          previousObjectives.get(node.id) ??
          previousObjectiveIdentities.get(`${node.config.questRef}\0${node.config.key}`);
        if (
          previous &&
          (previous.config.key !== node.config.key ||
            previous.config.publicAlias !== node.config.publicAlias ||
            previous.nodeType !== node.nodeType)
        ) {
          throw new UnprocessableEntityException({
            code: "flow-book.objective-identity-immutable",
            message: "A saved Objective's key, alias and family are fixed.",
            diagnostics: [
              {
                code: "flow-book.objective-identity-immutable",
                path: `pages.${(page.body as FlowPageBody).pageId}.nodes.${node.id}.config`,
                message: "You can change the Objective's name while keeping its identity.",
              },
            ],
          });
        }
      }
      for (const node of (page.body as FlowPageBody).nodes.filter((node) => node.nodeType === "quest")) {
        const previous = previousById.get(node.id) ?? previousByKey.get(node.config.questKey);
        if (
          previous &&
          (previous.config.questKey !== node.config.questKey || previous.config.publicAlias !== node.config.publicAlias)
        ) {
          throw new UnprocessableEntityException({
            code: "flow-book.quest-identity-immutable",
            message: "A saved Quest's key and alias are fixed. You can change its title.",
            diagnostics: [
              {
                code: "flow-book.quest-identity-immutable",
                path: `pages.${(page.body as FlowPageBody).pageId}.nodes.${node.id}.config`,
                message: "The Quest's key and alias cannot change.",
              },
            ],
          });
        }
      }
    }
    const survivingIds = new Set(graph.nodeIndex.map((node) => node.nodeId));
    const removedIds = new Set(
      previousPages
        .flatMap((page) => (page.body.nodes as FlowPageBody["nodes"]).map((node) => node.id))
        .filter((id) => !survivingIds.has(id)),
    );
    const impact = graph.references.filter((reference) => removedIds.has(reference.targetNodeId));
    if (impact.length) {
      throw new UnprocessableEntityException({
        message: "Cannot delete referenced nodes. Fix and save the references in the listed pages first.",
        code: "flow-book.node-referenced",
        impact,
      });
    }
  }

  private async createComponent(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    operation: SaveCompositionUnitDto["createComponents"][number],
  ): Promise<CompositionComponent> {
    this.kinds.assertOwner(operation.kind, "component");
    const schemaVersion = this.requireVersion(operation.kind, operation.schemaVersion);
    await this.assertKeyAvailable(manager, CompositionComponent, tenantId, compositionId, operation.key, "component");
    return manager.save(
      CompositionComponent,
      manager.create(CompositionComponent, {
        tenantId,
        compositionId,
        kind: operation.kind,
        key: operation.key,
        label: operation.label,
        body: this.kinds.validate(operation.kind, operation.body),
        authoringMetadata: operation.authoringMetadata ?? {},
        schemaVersion,
        lockVersion: 1,
      }),
    );
  }

  private async updateComponent(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    operation: SaveCompositionUnitDto["updateComponents"][number],
  ) {
    const current = await this.requireCurrent(
      manager,
      CompositionComponent,
      tenantId,
      compositionId,
      operation.id,
      operation.expectedLockVersion,
    );
    this.kinds.assertOwner(current.kind, "component");
    const schemaVersion = this.requireVersion(current.kind, operation.schemaVersion);
    const result = await manager.update(
      CompositionComponent,
      {
        id: current.id,
        tenantId,
        compositionId,
        lockVersion: operation.expectedLockVersion,
        deletedAt: IsNull(),
      },
      {
        ...(operation.label !== undefined ? { label: operation.label } : {}),
        ...(operation.body !== undefined
          ? {
              body: this.kinds.validate(current.kind, operation.body),
              schemaVersion,
            }
          : {}),
        ...(operation.authoringMetadata !== undefined ? { authoringMetadata: operation.authoringMetadata } : {}),
        lockVersion: () => `"lock_version" + 1`,
      } as QueryDeepPartialEntity<CompositionComponent>,
    );
    if (!result.affected) this.conflict(current.label, current.lockVersion);
  }

  private async createPlacement(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    operation: SaveCompositionUnitDto["createPlacements"][number],
  ) {
    if (operation.definitionId) throw new BadRequestException("This Save Unit does not accept linked Definitions.");
    this.kinds.assertOwner(operation.kind, "placement");
    const schemaVersion = this.requireVersion(operation.kind, operation.schemaVersion);
    await this.assertKeyAvailable(manager, Placement, tenantId, compositionId, operation.key, "placement");
    await manager.save(
      Placement,
      manager.create(Placement, {
        tenantId,
        compositionId,
        scenarioDraftId: null,
        definitionId: null,
        kind: operation.kind,
        key: operation.key,
        label: operation.label,
        body: this.validatePlacement(operation.kind, operation.body),
        authoringMetadata: operation.authoringMetadata ?? {},
        schemaVersion,
        lockVersion: 1,
      }),
    );
  }

  private async updatePlacement(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    operation: SaveCompositionUnitDto["updatePlacements"][number],
    unitType: AuthoringSaveUnitType,
  ) {
    if (operation.definitionId !== undefined)
      throw new BadRequestException("This Save Unit does not change linked Definitions.");
    const current = await this.requireCurrent(
      manager,
      Placement,
      tenantId,
      compositionId,
      operation.id,
      operation.expectedLockVersion,
    );
    this.kinds.assertOwner(current.kind, "placement");
    const schemaVersion = this.requireVersion(current.kind, operation.schemaVersion);
    const semanticPatchCount =
      Number(operation.bodyPatch !== undefined || operation.removeBodyKeys !== undefined) +
      Number(operation.regionBehaviorsPatch !== undefined);
    if (
      (operation.body !== undefined && semanticPatchCount > 0) ||
      (semanticPatchCount > 1 && unitType !== "region-flow-repair")
    ) {
      throw new BadRequestException("Use only one body update mode.");
    }
    const mergedBody =
      unitType === "region-flow-repair" && operation.regionBehaviorsPatch !== undefined
        ? omitKeys(
            {
              ...applyRegionBehaviorsPatch(current, operation.regionBehaviorsPatch, this.modules, true),
              ...(operation.bodyPatch ?? {}),
            },
            operation.removeBodyKeys ?? [],
          )
        : operation.regionBehaviorsPatch !== undefined
          ? applyRegionBehaviorsPatch(current, operation.regionBehaviorsPatch, this.modules)
          : operation.bodyPatch !== undefined || operation.removeBodyKeys !== undefined
            ? omitKeys({ ...current.body, ...(operation.bodyPatch ?? {}) }, operation.removeBodyKeys ?? [])
            : undefined;
    const nextBody =
      operation.body !== undefined
        ? this.validatePlacement(
            current.kind,
            unitType === "map" ? preserveAdjacentAuthoring(current, operation.body) : operation.body,
          )
        : mergedBody !== undefined
          ? this.validatePlacement(current.kind, mergedBody)
          : undefined;
    const nextAuthoringMetadata =
      operation.authoringMetadata !== undefined
        ? operation.authoringMetadata
        : operation.regionBehaviorsPatch !== undefined
          ? applyRegionBehaviorMetadata(current, operation.regionBehaviorsPatch)
          : undefined;
    const result = await manager.update(
      Placement,
      {
        id: current.id,
        tenantId,
        compositionId,
        lockVersion: operation.expectedLockVersion,
        deletedAt: IsNull(),
      },
      {
        ...(operation.label !== undefined ? { label: operation.label } : {}),
        ...(nextBody !== undefined ? { body: nextBody, schemaVersion } : {}),
        ...(nextAuthoringMetadata !== undefined ? { authoringMetadata: nextAuthoringMetadata } : {}),
        lockVersion: () => `"lock_version" + 1`,
      } as QueryDeepPartialEntity<Placement>,
    );
    if (!result.affected) this.conflict(current.label, current.lockVersion);
  }

  private async loadSaveUnitRows(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    dto: SaveCompositionUnitDto,
    changedRows: number,
  ): Promise<SaveUnitRows> {
    const componentIds = [
      ...dto.updateComponents.map((operation) => operation.id),
      ...dto.deleteComponents.map((operation) => operation.id),
    ];
    const placementIds = [
      ...dto.updatePlacements.map((operation) => operation.id),
      ...dto.deletePlacements.map((operation) => operation.id),
    ];
    const components = componentIds.length
      ? await manager.find(CompositionComponent, {
          where: {
            tenantId,
            compositionId,
            id: In(componentIds),
            deletedAt: IsNull(),
          },
        })
      : [];
    const placements = placementIds.length
      ? await manager.find(Placement, {
          where: {
            tenantId,
            compositionId,
            id: In(placementIds),
            deletedAt: IsNull(),
          },
        })
      : [];
    return {
      changedRows,
      components,
      componentsById: new Map(components.map((row) => [row.id, row])),
      placementsById: new Map(placements.map((row) => [row.id, row])),
    };
  }

  private async assertSingleSemanticUnit(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    dto: SaveCompositionUnitDto,
    nodeCommandPageIds?: readonly string[],
    nodeCommandCreatedPageIds: readonly string[] = [],
    nodeCommandCreateBook = false,
    nodeCommandBookEdit = false,
    nodeCommandDeletedPageIds: readonly string[] = [],
  ): Promise<void> {
    const changedRows = operationCount(dto);
    if (changedRows === 0) throw new BadRequestException("The Save Unit contains no changes.");

    const rows = await this.loadSaveUnitRows(manager, tenantId, compositionId, dto, changedRows);

    if (
      dto.createComponents.some((row) => row.key === "server:global-flow") ||
      dto.updateComponents.some((row) => rows.componentsById.get(row.id)?.key === "server:global-flow")
    ) {
      throw new BadRequestException("The legacy Global Flow is retired. Use the Flow Book.");
    }

    if (nodeCommandPageIds) {
      this.assertNodeCommandUnit(dto, rows, {
        pageIds: nodeCommandPageIds,
        createdPageIds: nodeCommandCreatedPageIds,
        createBook: nodeCommandCreateBook,
        bookEdit: nodeCommandBookEdit,
        deletedPageIds: nodeCommandDeletedPageIds,
      });
      return;
    }

    if (dto.unit.type === "map") {
      this.assertMapUnit(dto, rows);
      return;
    }

    const resourceKey = dto.unit.resourceKey?.trim();
    if (!resourceKey) throw new BadRequestException("The Save Unit must name the changed resource.");

    if (dto.unit.type === "quest-flow") {
      await this.assertQuestFlowUnit(manager, tenantId, compositionId, dto, rows.componentsById);
      return;
    }

    this.assertResourceUnit(dto, rows, resourceKey);
  }

  private assertResourceUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    switch (dto.unit.type) {
      case "resource-pack":
        return this.assertResourcePackUnit(dto, rows, resourceKey);
      case "flow-book":
        return this.assertFlowBookUnit(dto, rows, resourceKey);
      case "flow-node-move":
        return this.assertNodeMoveUnit(dto, rows, resourceKey);
      case "flow-page":
        return this.assertFlowPageUnit(dto, rows, resourceKey);
      case "conversation":
        return this.assertConversationUnit(dto, rows, resourceKey);
      case "story-variable":
        return this.assertStoryVariableUnit(dto, rows, resourceKey);
      case "scoped-flow":
        return this.assertScopedFlowUnit(dto, rows, resourceKey);
      case "region-behaviors":
        return this.assertRegionBehaviorsUnit(dto, rows, resourceKey);
      case "region-flow-repair":
        return this.assertRegionFlowRepairUnit(dto, rows, resourceKey);
      default:
        return this.invalidUnit(dto.unit.type);
    }
  }

  private assertNodeCommandUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, scope: NodeCommandScope): void {
    const { components } = rows;
    const created = new Set(scope.createdPageIds);
    const createdBooks = dto.createComponents.filter(
      (operation) => operation.kind === CONTENT_KIND.FLOW_BOOK && operation.key === "server:flow-book",
    );
    const createdPages = dto.createComponents.filter((operation) => operation.kind === CONTENT_KIND.FLOW_PAGE);
    const pages = components.filter((row) => row.kind === CONTENT_KIND.FLOW_PAGE);
    const book = components.find((row) => row.kind === CONTENT_KIND.FLOW_BOOK && row.key === "server:flow-book");
    if (
      nodeCommandCountsInvalid(dto, rows, scope, { created, pages, book }) ||
      nodeCommandExistingPagesInvalid(dto, rows, scope, pages) ||
      nodeCommandCreatesInvalid(dto, scope, { created, createdBooks, createdPages })
    ) {
      this.invalidUnit("page commands");
    }
  }

  private assertMapUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows): void {
    this.assertMapPageUpdates(dto, rows.componentsById);
    if (mapUnitInvalid(dto, rows.placementsById)) this.invalidUnit("map");
  }

  private assertResourcePackUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    const created = dto.createComponents[0];
    const updated = dto.updateComponents[0];
    const updatedRow = updated ? rows.componentsById.get(updated.id) : undefined;
    const ownerOperationCount =
      Number(created?.kind === CONTENT_KIND.RESOURCE_PACK && created.key === resourceKey) +
      Number(updatedRow?.kind === CONTENT_KIND.RESOURCE_PACK && updatedRow.key === resourceKey);
    if (
      resourceKey !== "server:resource-pack" ||
      ownerOperationCount !== 1 ||
      dto.createComponents.length + dto.updateComponents.length !== 1 ||
      dto.deleteComponents.length > 0 ||
      dto.createPlacements.length + dto.updatePlacements.length + dto.deletePlacements.length > 0
    )
      this.invalidUnit("resource pack");
  }

  private assertFlowBookUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    const ordinaryBookSave = isFlowBookOrganizationSave(dto, rows.componentsById);
    if (
      resourceKey !== "server:flow-book" ||
      dto.createPlacements.length + dto.updatePlacements.length + dto.deletePlacements.length > 0 ||
      (!ordinaryBookSave && !isFirstFlowBookBootstrap(dto))
    )
      this.invalidUnit("Flow Book");
  }

  private assertNodeMoveUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    if (
      !resourceKey.startsWith("flow-node:") ||
      rows.changedRows !== 2 ||
      dto.updateComponents.length !== 2 ||
      rows.components.length !== 2
    ) {
      this.invalidUnit("node move");
    }
    const movedRows = dto.updateComponents.map((operation) => rows.componentsById.get(operation.id)!);
    this.assertNodeMoveRowsUntouched(dto, movedRows);
    const nodeId = resourceKey.slice("flow-node:".length);
    const current = movedRows.map(
      (row) =>
        this.kinds.projectStored(CONTENT_KIND.FLOW_PAGE, row.schemaVersion, row.body).body as unknown as FlowPageBody,
    );
    const sourceIndex = current.findIndex((page) => page.nodes.some((node) => node.id === nodeId));
    if (sourceIndex < 0) this.invalidUnit("node move");
    const destinationIndex = 1 - sourceIndex;
    const source = current[sourceIndex];
    const destination = current[destinationIndex];
    if (!source || !destination) this.invalidUnit("node move");
    const node = source.nodes.find((entry) => entry.id === nodeId)!;
    if (source.pageId === destination.pageId || destination.nodes.some((entry) => entry.id === nodeId))
      this.invalidUnit("node move");
    const expected = [...current];
    expected[sourceIndex] = {
      ...source,
      nodes: source.nodes.filter((entry) => entry.id !== nodeId),
      edges: source.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
    };
    expected[destinationIndex] = { ...destination, nodes: [...destination.nodes, node] };
    for (const [index, operation] of dto.updateComponents.entries()) {
      if (!isDeepStrictEqual(operation.body, expected[index])) this.invalidUnit("node move");
    }
  }

  private assertNodeMoveRowsUntouched(dto: SaveCompositionUnitDto, movedRows: CompositionComponent[]): void {
    for (const [index, row] of movedRows.entries()) {
      const operation = dto.updateComponents[index];
      if (!operation || row.kind !== CONTENT_KIND.FLOW_PAGE || !flowPageRowId(row)) this.invalidUnit("node move");
      if (row.lockVersion !== operation.expectedLockVersion) this.conflict(row.label, row.lockVersion, row.key);
      if (
        (operation.label !== undefined && operation.label !== row.label) ||
        (operation.authoringMetadata !== undefined &&
          !isDeepStrictEqual(operation.authoringMetadata, row.authoringMetadata))
      )
        this.invalidUnit("node move");
    }
  }

  private assertFlowPageUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    const contextCreates = dto.createComponents.filter(isContextCreate);
    const pageUnit = {
      ...dto,
      createComponents: dto.createComponents.filter((operation) => !isContextCreate(operation)),
    };
    if (
      !resourceKey.startsWith("flow-page:") ||
      operationCount(pageUnit) !== 1 ||
      dto.deleteComponents.length > 0 ||
      dto.createPlacements.length + dto.updatePlacements.length + dto.deletePlacements.length > 0 ||
      !allComponentOperationsTarget(pageUnit, rows.componentsById, resourceKey, CONTENT_KIND.FLOW_PAGE) ||
      !flowPageOperationsMatchIdentity(pageUnit, resourceKey)
    )
      this.invalidUnit("Flow Page");
    if (contextCreates.length) {
      const update = pageUnit.updateComponents[0];
      const body =
        pageUnit.createComponents[0]?.body ??
        update?.body ??
        (update ? rows.componentsById.get(update.id)?.body : undefined);
      const referencedKeys = storyResourceKeys(body);
      if (contextCreates.some((operation) => !referencedKeys.has(operation.key))) this.invalidUnit("Story resource");
    }
  }

  private assertConversationUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    const { componentsById } = rows;
    const ownedByConversation = (row: CompositionComponent | undefined) =>
      row?.kind === CONTENT_KIND.GLOBAL_FLOW && row.key === resourceKey;
    const contextValid =
      dto.createComponents.every(
        (operation) =>
          (operation.kind === CONTENT_KIND.GLOBAL_FLOW && operation.key === resourceKey) || isContextCreate(operation),
      ) &&
      dto.updateComponents.every((operation) => {
        const row = componentsById.get(operation.id);
        return ownedByConversation(row) || isContextRow(row);
      }) &&
      dto.deleteComponents.every((operation) => {
        const row = componentsById.get(operation.id);
        return ownedByConversation(row) || isContextRow(row);
      });
    const ownerCreates = dto.createComponents.filter(
      (operation) => operation.kind === CONTENT_KIND.GLOBAL_FLOW && operation.key === resourceKey,
    ).length;
    const ownerUpdates = dto.updateComponents.filter((operation) =>
      ownedByConversation(componentsById.get(operation.id)),
    ).length;
    const ownerDeletes = dto.deleteComponents.filter((operation) =>
      ownedByConversation(componentsById.get(operation.id)),
    ).length;
    if (
      !resourceKey.startsWith("conversation:") ||
      ownerCreates + ownerUpdates + ownerDeletes !== 1 ||
      dto.createPlacements.length + dto.updatePlacements.length + dto.deletePlacements.length > 0 ||
      !contextValid
    )
      this.invalidUnit("conversation");
  }

  private assertStoryVariableUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    if (
      rows.changedRows !== 1 ||
      dto.createComponents.length !== 1 ||
      dto.createComponents[0]?.kind !== CONTENT_KIND.VARIABLE ||
      dto.createComponents[0].key !== resourceKey ||
      dto.updateComponents.length > 0 ||
      dto.deleteComponents.length > 0 ||
      dto.createPlacements.length > 0 ||
      dto.updatePlacements.length > 0 ||
      dto.deletePlacements.length > 0
    )
      this.invalidUnit("Story variable");
  }

  private assertScopedFlowUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    const operation = dto.updatePlacements[0];
    const row = operation ? rows.placementsById.get(operation.id) : null;
    const patchKeys = Object.keys(operation?.bodyPatch ?? {});
    const directFlowPatch =
      (row?.kind === CONTENT_KIND.REGION || row?.kind === "world-point") &&
      row.key === resourceKey &&
      patchKeys.every((key) => key === "flow") &&
      (operation?.removeBodyKeys ?? []).every((key) => key === "flow") &&
      (patchKeys.length > 0 || operation?.removeBodyKeys !== undefined);
    if (
      !contextComponentOperationsValid(dto, rows.componentsById) ||
      dto.updatePlacements.length !== 1 ||
      !operation ||
      !row ||
      operation.body !== undefined ||
      operation.label !== undefined ||
      operation.authoringMetadata !== undefined ||
      operation.regionBehaviorsPatch !== undefined ||
      !directFlowPatch
    )
      this.invalidUnit("contextual Flow");
    if (directFlowPatch && row.kind === CONTENT_KIND.REGION) validateRegionEventFlow(operation?.bodyPatch?.flow);
  }

  private assertRegionBehaviorsUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    const operation = dto.updatePlacements[0];
    const row = operation ? rows.placementsById.get(operation.id) : null;
    if (
      rows.changedRows !== 1 ||
      dto.updatePlacements.length !== 1 ||
      !operation ||
      !row ||
      row.kind !== CONTENT_KIND.REGION ||
      row.key !== resourceKey ||
      operation.body !== undefined ||
      operation.label !== undefined ||
      (operation.authoringMetadata !== undefined &&
        !isRegionBehaviorMetadataUpdate(row.authoringMetadata, operation.authoringMetadata)) ||
      operation.bodyPatch !== undefined ||
      operation.removeBodyKeys !== undefined ||
      operation.regionBehaviorsPatch === undefined
    )
      this.invalidUnit("Region behaviors");
  }

  private assertRegionFlowRepairUnit(dto: SaveCompositionUnitDto, rows: SaveUnitRows, resourceKey: string): void {
    const operation = dto.updatePlacements[0];
    const row = operation ? rows.placementsById.get(operation.id) : null;
    const patchKeys = Object.keys(operation?.bodyPatch ?? {});
    if (
      rows.changedRows !== 1 ||
      dto.updatePlacements.length !== 1 ||
      !operation ||
      !row ||
      row.kind !== CONTENT_KIND.REGION ||
      row.key !== resourceKey ||
      operation.body !== undefined ||
      operation.label !== undefined ||
      (operation.authoringMetadata !== undefined &&
        !isRegionBehaviorMetadataUpdate(row.authoringMetadata, operation.authoringMetadata)) ||
      operation.regionBehaviorsPatch === undefined ||
      patchKeys.length !== 1 ||
      patchKeys[0] !== "flow" ||
      operation.removeBodyKeys !== undefined
    )
      this.invalidUnit("Region Flow repair");
    validateRegionEventFlow(operation?.bodyPatch?.flow);
  }

  private async assertQuestFlowUnit(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    dto: SaveCompositionUnitDto,
    componentsById: Map<string, CompositionComponent>,
  ): Promise<void> {
    const questKey = dto.unit.resourceKey!;
    this.assertQuestFlowOperationsCurrent(dto, componentsById);
    if (dto.createPlacements.length || dto.updatePlacements.length || dto.deletePlacements.length)
      this.invalidUnit("Quest Flow");
    const existing = await manager.find(CompositionComponent, {
      where: { tenantId, compositionId, deletedAt: IsNull() },
    });
    const previousBook = existing.find((row) => row.kind === CONTENT_KIND.FLOW_BOOK) ?? null;
    this.assertQuestFlowKinds(dto, componentsById);
    const createdPages = dto.createComponents.filter((row) => row.kind === CONTENT_KIND.FLOW_PAGE);
    const updatedPages = dto.updateComponents.filter(
      (row) => componentsById.get(row.id)?.kind === CONTENT_KIND.FLOW_PAGE,
    );
    if (createdPages.length > 1 || createdPages.length + updatedPages.length === 0) this.invalidUnit("Quest Flow");
    const previousPages = existing
      .filter((row) => row.kind === CONTENT_KIND.FLOW_PAGE)
      .map((row) => row.body as FlowPageBody);
    const nextPages = this.questFlowNextPages(existing, previousPages, updatedPages, createdPages);
    const quests = nextPages.flatMap((page) =>
      page.nodes.filter((node) => node.nodeType === "quest" && node.config.questKey === questKey),
    );
    if (quests.length !== 1) this.invalidUnit("Quest Flow");
    const [quest] = quests;
    if (!quest) this.invalidUnit("Quest Flow");
    const questId = quest.id;
    const questBody = projectFlowQuests(nextPages).find((quest) => quest.nodeId === questId)?.body;
    this.assertQuestContextCreates(dto, storyResourceKeys(questBody));
    const previousQuest = previousPages
      .flatMap((page) => page.nodes)
      .find((node) => node.nodeType === "quest" && node.config.questKey === questKey);
    if (previousQuest && previousQuest.id !== questId) this.invalidUnit("Quest Flow");
    const previousStripped = stripQuestPages(previousPages, questId);
    const nextStripped = stripQuestPages(nextPages, questId);
    this.assertQuestPagesOnlyGainQuest(updatedPages, componentsById, previousStripped, nextStripped);
    const bookCreates = dto.createComponents.filter((row) => row.kind === CONTENT_KIND.FLOW_BOOK);
    const bookUpdates = dto.updateComponents.filter(
      (row) => componentsById.get(row.id)?.kind === CONTENT_KIND.FLOW_BOOK,
    );
    if (createdPages.length) {
      this.assertQuestPageCreation(existing, nextPages, nextStripped, previousQuest, bookCreates, bookUpdates);
    } else if (
      !previousQuest ||
      bookCreates.length ||
      (bookUpdates.length > 0 &&
        !this.isGeneratedQuestPageBookRename(bookUpdates, previousBook, existing, nextPages, questId))
    )
      this.invalidUnit("Quest Flow");
    this.assertObjectiveVariableCreates(dto, nextPages, questId);
    this.assertQuestOperationProvenance(dto, componentsById, questId);
  }

  private assertQuestFlowOperationsCurrent(
    dto: SaveCompositionUnitDto,
    componentsById: Map<string, CompositionComponent>,
  ): void {
    for (const operation of [...dto.updateComponents, ...dto.deleteComponents]) {
      const current = componentsById.get(operation.id);
      if (!current) throw new NotFoundException("Component not found");
      if (current.lockVersion !== operation.expectedLockVersion)
        this.conflict(current.label, current.lockVersion, current.key);
      if (
        "authoringMetadata" in operation &&
        operation.authoringMetadata !== undefined &&
        !isDeepStrictEqual(operation.authoringMetadata, current.authoringMetadata)
      )
        this.invalidUnit("Quest Flow");
    }
  }

  private assertQuestFlowKinds(dto: SaveCompositionUnitDto, componentsById: Map<string, CompositionComponent>): void {
    const allowedKinds = new Set<string>([
      CONTENT_KIND.FLOW_BOOK,
      CONTENT_KIND.FLOW_PAGE,
      CONTENT_KIND.VARIABLE,
      CONTENT_KIND.EXTERNAL_VALUE,
    ]);
    if (
      dto.createComponents.some((row) => !allowedKinds.has(row.kind)) ||
      dto.updateComponents.some((row) => !allowedKinds.has(componentsById.get(row.id)!.kind)) ||
      dto.deleteComponents.some((row) => componentsById.get(row.id)!.kind !== CONTENT_KIND.VARIABLE)
    )
      this.invalidUnit("Quest Flow");
  }

  private questFlowNextPages(
    existing: CompositionComponent[],
    previousPages: FlowPageBody[],
    updatedPages: SaveCompositionUnitDto["updateComponents"],
    createdPages: SaveCompositionUnitDto["createComponents"],
  ): FlowPageBody[] {
    const nextPages = previousPages.map((page) => {
      const row = existing.find((row) => row.key === `flow-page:${page.pageId}`)!;
      const operation = updatedPages.find((operation) => operation.id === row.id);
      return operation ? (this.kinds.validate(CONTENT_KIND.FLOW_PAGE, operation.body ?? {}) as FlowPageBody) : page;
    });
    for (const operation of createdPages) {
      const body = this.kinds.validate(CONTENT_KIND.FLOW_PAGE, operation.body) as FlowPageBody;
      if (operation.key !== `flow-page:${body.pageId}`) this.invalidUnit("Quest Flow");
      nextPages.push(body);
    }
    return nextPages;
  }

  private assertQuestContextCreates(dto: SaveCompositionUnitDto, referencedContextKeys: ReadonlySet<string>): void {
    for (const operation of dto.createComponents.filter(
      (row) => row.kind === CONTENT_KIND.VARIABLE || row.kind === CONTENT_KIND.EXTERNAL_VALUE,
    )) {
      if (!isContextCreate(operation) && operation.kind === CONTENT_KIND.EXTERNAL_VALUE)
        this.invalidUnit("Story resource");
      if (isContextCreate(operation) && !referencedContextKeys.has(operation.key)) this.invalidUnit("Story resource");
    }
  }

  private assertQuestPagesOnlyGainQuest(
    updatedPages: SaveCompositionUnitDto["updateComponents"],
    componentsById: Map<string, CompositionComponent>,
    previousStripped: FlowPageBody[],
    nextStripped: FlowPageBody[],
  ): void {
    for (const operation of updatedPages) {
      const current = componentsById.get(operation.id)!;
      const pageId = (current.body as FlowPageBody).pageId;
      if (
        !isDeepStrictEqual(
          previousStripped.find((page) => page.pageId === pageId),
          nextStripped.find((page) => page.pageId === pageId),
        )
      )
        this.invalidUnit("Quest Flow");
    }
  }

  private assertQuestPageCreation(
    existing: CompositionComponent[],
    nextPages: FlowPageBody[],
    nextStripped: FlowPageBody[],
    previousQuest: FlowPageNode | undefined,
    bookCreates: SaveCompositionUnitDto["createComponents"],
    bookUpdates: SaveCompositionUnitDto["updateComponents"],
  ): void {
    const page = nextPages.at(-1)!;
    if (previousQuest || nextStripped.at(-1)!.nodes.length) this.invalidUnit("Quest Flow");
    const book = existing.find((row) => row.kind === CONTENT_KIND.FLOW_BOOK);
    const [bookCreate] = bookCreates;
    const [bookUpdate] = bookUpdates;
    if (
      book
        ? bookCreates.length !== 0 || bookUpdates.length !== 1 || bookUpdate?.id !== book.id
        : bookCreates.length !== 1 || bookUpdates.length !== 0 || bookCreate?.key !== "server:flow-book"
    )
      this.invalidUnit("Quest Flow");
    const nextBook = this.kinds.validate(
      CONTENT_KIND.FLOW_BOOK,
      (bookCreate ?? bookUpdate)?.body ?? {},
    ) as FlowBookBody;
    const currentBook = book?.body as FlowBookBody | undefined;
    const entry = nextBook.pages.find((entry) => entry.id === page.pageId);
    const currentQuestChapter = currentBook?.chapters.find((chapter) => chapter.label === "Quest");
    const questChapter = nextBook.chapters.find(
      (chapter) => chapter.id === entry?.chapterId && chapter.label === "Quest",
    );
    if (
      !entry ||
      !questChapter ||
      (currentQuestChapter && currentQuestChapter.id !== questChapter.id) ||
      !isDeepStrictEqual(
        nextBook.pages.filter((entry) => entry.id !== page.pageId),
        currentBook?.pages ?? [],
      ) ||
      !isDeepStrictEqual(
        nextBook.chapters.filter((chapter) => !(!currentQuestChapter && chapter.id === questChapter.id)),
        currentBook?.chapters ?? [],
      )
    )
      this.invalidUnit("Quest Flow");
  }

  private assertObjectiveVariableCreates(
    dto: SaveCompositionUnitDto,
    nextPages: FlowPageBody[],
    questId: string,
  ): void {
    const objectiveNodes = nextPages
      .flatMap((page) => page.nodes)
      .filter((node) => isQuestObjectiveNode(node.nodeType) && node.config.questRef === questId);
    for (const operation of dto.createComponents.filter(
      (row) => row.kind === CONTENT_KIND.VARIABLE && !isContextCreate(row),
    )) {
      const objective = objectiveNodes.find((node) =>
        [node.config.progressVariableKey, node.config.completionVariableKey].includes(operation.key),
      );
      const expected =
        objective &&
        generatedObjectiveVariable(questId, objective.id, objectiveRuntimeFields(objective.nodeType, objective.config));
      if (
        !expected ||
        operation.key !== expected.key ||
        !isDeepStrictEqual(operation.authoringMetadata, expected.authoringMetadata) ||
        !isDeepStrictEqual(operation.body, expected.body)
      )
        this.invalidUnit("Objective variable");
    }
  }

  private assertQuestOperationProvenance(
    dto: SaveCompositionUnitDto,
    componentsById: Map<string, CompositionComponent>,
    questId: string,
  ): void {
    for (const operation of [...dto.updateComponents, ...dto.deleteComponents]) {
      const row = componentsById.get(operation.id)!;
      if (row.kind === CONTENT_KIND.EXTERNAL_VALUE) this.invalidUnit("Story resource");
      if (row.kind !== CONTENT_KIND.VARIABLE) continue;
      const provenance = row.authoringMetadata.generatedByObjective as { questNodeId?: string } | undefined;
      if (provenance?.questNodeId !== questId) this.invalidUnit("Objective variable");
    }
  }

  /**
   * A guided Quest title may rename its generated origin Page and the matching
   * Book entry in the same atomic Save Unit. Every other Book mutation remains
   * an organization save, so it cannot hide inside a Quest edit.
   */
  private isGeneratedQuestPageBookRename(
    bookUpdates: SaveCompositionUnitDto["updateComponents"],
    previousBook: CompositionComponent | null,
    existing: CompositionComponent[],
    nextPages: FlowPageBody[],
    questId: string,
  ): boolean {
    const [operation] = bookUpdates;
    if (!previousBook || bookUpdates.length !== 1 || !operation) return false;
    if (
      operation.id !== previousBook.id ||
      operation.expectedLockVersion !== previousBook.lockVersion ||
      operation.body === undefined ||
      (operation.label !== undefined && operation.label !== previousBook.label) ||
      (operation.authoringMetadata !== undefined &&
        !isDeepStrictEqual(operation.authoringMetadata, previousBook.authoringMetadata))
    )
      return false;
    const generatedPage = existing.find(
      (row) =>
        row.kind === CONTENT_KIND.FLOW_PAGE &&
        row.authoringMetadata.generatedName === true &&
        row.authoringMetadata.questNodeId === questId,
    );
    const quest = nextPages
      .flatMap((page) => page.nodes)
      .find((node) => node.id === questId && node.nodeType === "quest");
    if (!generatedPage || !quest) return false;
    const pageId = typeof generatedPage.body.pageId === "string" ? generatedPage.body.pageId : null;
    const currentBook = this.kinds.validate(CONTENT_KIND.FLOW_BOOK, previousBook.body) as FlowBookBody;
    const nextBook = this.kinds.validate(CONTENT_KIND.FLOW_BOOK, operation.body) as FlowBookBody;
    const pages = currentBook.pages;
    if (!pageId || !pages.some((page) => page.id === pageId)) return false;
    const label = String(quest.config.title ?? "").trim() || "New Quest";
    const expected = {
      ...currentBook,
      pages: pages.map((page) => (page.id === pageId ? { ...page, label } : page)),
    };
    return isDeepStrictEqual(nextBook, expected);
  }

  private invalidUnit(label: string): never {
    throw new BadRequestException(`The Save Unit "${label}" contains changes that belong to another unit.`);
  }

  private requireVersion(kind: string, requested?: number): number {
    if (!this.kinds.has(kind)) throw new BadRequestException(`Content type "${kind}" is not available.`);
    const current = this.kinds.get(kind).schemaVersion;
    if (requested !== undefined && requested !== current) {
      throw new BadRequestException(`Version ${requested} is not supported for "${kind}".`);
    }
    return current;
  }

  private validatePlacement(kind: string, body: Record<string, unknown>): Record<string, unknown> {
    return this.kinds.validate(kind, body);
  }

  private async assertKeyAvailable<T extends CompositionComponent | Placement>(
    manager: EntityManager,
    entity: EntityTarget<T>,
    tenantId: string,
    compositionId: string,
    key: string,
    label: string,
  ) {
    const existing = await manager.findOne(entity, {
      where: { tenantId, compositionId, key } as FindOptionsWhere<T>,
      withDeleted: true,
    });
    if (existing) throw new ConflictException(`A ${label} with key "${key}" already exists in this Composition.`);
  }

  private async requireCurrent<T extends CompositionComponent | Placement>(
    manager: EntityManager,
    entity: EntityTarget<T>,
    tenantId: string,
    compositionId: string,
    id: string,
    expectedLockVersion: number,
  ): Promise<T> {
    const current = await manager.findOne(entity, {
      where: {
        id,
        tenantId,
        compositionId,
        deletedAt: IsNull(),
      } as FindOptionsWhere<T>,
    });
    if (!current) throw new NotFoundException("Authoring resource not found");
    if (current.lockVersion !== expectedLockVersion) this.conflict(current.label, current.lockVersion);
    return current;
  }

  private async deleteRow<T extends CompositionComponent | Placement>(
    manager: EntityManager,
    entity: EntityTarget<T>,
    tenantId: string,
    compositionId: string,
    operation: SaveCompositionUnitDto["deleteComponents"][number],
  ) {
    const current = await this.requireCurrent(
      manager,
      entity,
      tenantId,
      compositionId,
      operation.id,
      operation.expectedLockVersion,
    );
    const result = await manager.update(
      entity,
      {
        id: current.id,
        tenantId,
        compositionId,
        lockVersion: operation.expectedLockVersion,
        deletedAt: IsNull(),
      },
      {
        deletedAt: () => "CURRENT_TIMESTAMP",
        lockVersion: () => `"lock_version" + 1`,
      } as QueryDeepPartialEntity<T>,
    );
    if (!result.affected) this.conflict(current.label, current.lockVersion);
  }

  private conflict(label: string, currentLockVersion: number, resourceKey?: string): never {
    throw new ConflictException({
      message: `"${label}" was updated by someone else. Reload and try again.`,
      currentLockVersion,
      ...(resourceKey ? { resourceKey } : {}),
    });
  }
}

function omitKeys(body: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const next = { ...body };
  for (const key of keys) delete next[key];
  return next;
}

function operationCount(dto: SaveCompositionUnitDto): number {
  return (
    dto.createComponents.length +
    dto.updateComponents.length +
    dto.deleteComponents.length +
    dto.createPlacements.length +
    dto.updatePlacements.length +
    dto.deletePlacements.length
  );
}

function allComponentOperationsTarget(
  dto: SaveCompositionUnitDto,
  currentById: Map<string, CompositionComponent>,
  resourceKey: string,
  kind: string,
): boolean {
  return (
    dto.createComponents.every((operation) => operation.key === resourceKey && operation.kind === kind) &&
    dto.updateComponents.every((operation) => {
      const row = currentById.get(operation.id);
      return row?.key === resourceKey && row.kind === kind;
    }) &&
    dto.deleteComponents.every((operation) => {
      const row = currentById.get(operation.id);
      return row?.key === resourceKey && row.kind === kind;
    })
  );
}

function flowPageOperationsMatchIdentity(dto: SaveCompositionUnitDto, resourceKey: string): boolean {
  const pageId = resourceKey.slice("flow-page:".length);
  return (
    dto.createComponents.every((operation) => operation.body.pageId === pageId) &&
    dto.updateComponents.every((operation) => operation.body === undefined || operation.body.pageId === pageId)
  );
}

function isFirstFlowBookBootstrap(dto: SaveCompositionUnitDto): boolean {
  if (dto.createComponents.length !== 2 || dto.updateComponents.length > 0 || dto.deleteComponents.length > 0)
    return false;
  const book = dto.createComponents.find((operation) => operation.kind === CONTENT_KIND.FLOW_BOOK);
  const page = dto.createComponents.find((operation) => operation.kind === CONTENT_KIND.FLOW_PAGE);
  const pageId = typeof page?.body.pageId === "string" ? page.body.pageId : null;
  const referencedPageIds = book ? flowBookPageIds(book.body) : null;
  return (
    book?.key === "server:flow-book" &&
    page !== undefined &&
    pageId !== null &&
    page.key === `flow-page:${pageId}` &&
    referencedPageIds?.length === 1 &&
    referencedPageIds[0] === pageId
  );
}

function isFlowBookOrganizationSave(
  dto: SaveCompositionUnitDto,
  currentById: Map<string, CompositionComponent>,
): boolean {
  const bookOperation = dto.updateComponents.find(
    (operation) => currentById.get(operation.id)?.kind === CONTENT_KIND.FLOW_BOOK,
  );
  const book = bookOperation && currentById.get(bookOperation.id);
  if (book?.kind !== CONTENT_KIND.FLOW_BOOK || book.key !== "server:flow-book") return false;
  const nextBook = bookOperation?.body as FlowBookBody | undefined;
  if (!nextBook || !Array.isArray(nextBook.pages)) return false;
  for (const operation of dto.updateComponents.filter((entry) => entry !== bookOperation)) {
    const page = currentById.get(operation.id);
    const nextEntry = nextBook.pages.find((entry) => entry.id === page?.body.pageId);
    const previousEntry = (book.body as FlowBookBody).pages.find((entry) => entry.id === page?.body.pageId);
    if (
      page?.kind !== CONTENT_KIND.FLOW_PAGE ||
      !previousEntry ||
      !nextEntry ||
      previousEntry.label === nextEntry.label ||
      operation.label !== nextEntry.label ||
      (operation.body !== undefined && !isDeepStrictEqual(operation.body, page.body))
    )
      return false;
    const expectedMetadata =
      page.authoringMetadata.generatedName === true
        ? { ...page.authoringMetadata, generatedName: false }
        : page.authoringMetadata;
    if (
      operation.authoringMetadata !== undefined
        ? !isDeepStrictEqual(operation.authoringMetadata, expectedMetadata)
        : page.authoringMetadata.generatedName === true
    )
      return false;
  }
  for (const page of currentById.values()) {
    if (page.kind !== CONTENT_KIND.FLOW_PAGE || page.authoringMetadata.generatedName !== true) continue;
    const before = (book.body as FlowBookBody).pages.find((entry) => entry.id === page.body.pageId);
    const after = nextBook.pages.find((entry) => entry.id === page.body.pageId);
    if (
      before &&
      after &&
      before.label !== after.label &&
      !dto.updateComponents.some((operation) => operation.id === page.id)
    )
      return false;
  }
  if (
    !dto.createComponents.every((operation) => {
      if (operation.kind !== CONTENT_KIND.FLOW_PAGE) return false;
      const pageId = typeof operation.body.pageId === "string" ? operation.body.pageId : null;
      return pageId !== null && operation.key === `flow-page:${pageId}`;
    })
  )
    return false;
  return dto.deleteComponents.every((operation) => currentById.get(operation.id)?.kind === CONTENT_KIND.FLOW_PAGE);
}

function contextComponentOperationsValid(
  dto: SaveCompositionUnitDto,
  currentById: Map<string, CompositionComponent>,
): boolean {
  return (
    dto.createComponents.every(isContextCreate) &&
    dto.updateComponents.every((operation) => isContextRow(currentById.get(operation.id))) &&
    dto.deleteComponents.every((operation) => isContextRow(currentById.get(operation.id)))
  );
}

function isContextCreate(operation: SaveCompositionUnitDto["createComponents"][number]): boolean {
  return (
    (operation.kind === CONTENT_KIND.VARIABLE || operation.kind === CONTENT_KIND.EXTERNAL_VALUE) &&
    operation.authoringMetadata?.contextCreated === true
  );
}

function isContextRow(row: CompositionComponent | undefined): boolean {
  return (
    !!row &&
    (row.kind === CONTENT_KIND.VARIABLE || row.kind === CONTENT_KIND.EXTERNAL_VALUE) &&
    row.authoringMetadata.contextCreated === true
  );
}

/** Map Save owns spatial fields, never adjacent Flow or NPC profile subresources. */
function preserveAdjacentAuthoring(placement: Placement, requested: Record<string, unknown>): Record<string, unknown> {
  const next = { ...placement.body, ...requested };
  // `worldKey` is the legacy spelling of `world`, and every resolver reads it first: a body that names
  // its world drops a stored one, or the map could never move a legacy row out of its old world.
  if ("world" in requested && !("worldKey" in requested)) delete next.worldKey;
  if ("flow" in placement.body) next.flow = placement.body.flow;
  else delete next.flow;
  if (placement.kind === CONTENT_KIND.REGION) {
    if ("modules" in placement.body) next.modules = placement.body.modules;
    else delete next.modules;
  }
  return next;
}

/** Excludes only this Quest's semantic closure; shared predicates remain protected. */
function stripQuestPages(pages: FlowPageBody[], questId: string): FlowPageBody[] {
  const nodes = pages.flatMap((page) => page.nodes);
  const edges = pages.flatMap((page) => page.edges);
  const owned = new Set([
    questId,
    ...nodes
      .filter((node) => isQuestObjectiveNode(node.nodeType) && node.config.questRef === questId)
      .map((node) => node.id),
  ]);
  const questPage = pages.find((page) => page.nodes.some((node) => node.id === questId));
  if (questPage) {
    const chain = projectQuestRewardChain(pages, questPage.pageId, questId);
    if (!chain.diagnostics.length) for (const id of chain.nodeIds) owned.add(id);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (
        owned.has(node.id) ||
        ![
          "condition.comparison",
          "condition.all",
          "condition.any",
          "condition.not",
          "condition.objective-completed",
        ].includes(node.nodeType)
      )
        continue;
      const outputs = edges.filter((edge) => edge.source === node.id);
      if (outputs.length && outputs.every((edge) => owned.has(edge.target))) {
        owned.add(node.id);
        changed = true;
      }
    }
  }
  // Edges into an external consumer remain part of that consumer's saved state,
  // even when their source belongs to this Quest.
  return pages.map((page) => ({
    ...page,
    nodes: page.nodes.filter((node) => !owned.has(node.id)),
    edges: page.edges.filter((edge) => !owned.has(edge.target)),
  }));
}

function storyResourceKeys(value: unknown): Set<string> {
  const keys = new Set<string>();
  const visit = (candidate: unknown): void => {
    if (!candidate || typeof candidate !== "object") return;
    if (Array.isArray(candidate)) {
      candidate.forEach(visit);
      return;
    }
    for (const [field, child] of Object.entries(candidate as Record<string, unknown>)) {
      if (
        (field === "variableKey" || field === "externalKey" || field.endsWith("VariableKey")) &&
        typeof child === "string"
      )
        keys.add(child);
      visit(child);
    }
  };
  visit(value);
  return keys;
}

function comparableBookWithoutNewPages(dto: SaveCompositionUnitDto, bookUpdate: ComponentUpdate | undefined): unknown {
  const newPageIds = new Set(
    dto.createComponents.filter((entry) => entry.kind === CONTENT_KIND.FLOW_PAGE).map((entry) => entry.body.pageId),
  );
  return bookUpdate?.body && newPageIds.size
    ? {
        ...bookUpdate.body,
        pages: (bookUpdate.body as FlowBookBody).pages.filter((entry) => !newPageIds.has(entry.id)),
      }
    : bookUpdate?.body;
}

function bookHasRenamedLabels(bookUpdate: ComponentUpdate, renamed: ReadonlyMap<string, string>): boolean {
  return [...renamed].every(([id, label]) =>
    (bookUpdate.body as FlowBookBody).pages.some((page) => page.id === id && page.label === label),
  );
}

function nodeCommandCountsInvalid(
  dto: SaveCompositionUnitDto,
  rows: SaveUnitRows,
  scope: NodeCommandScope,
  context: { created: ReadonlySet<string>; pages: CompositionComponent[]; book: CompositionComponent | undefined },
): boolean {
  const { created, pages, book } = context;
  return (
    dto.unit.type !== "flow-page" ||
    rows.changedRows !== dto.updateComponents.length + dto.createComponents.length + dto.deleteComponents.length ||
    rows.components.length !== dto.updateComponents.length + dto.deleteComponents.length ||
    new Set(scope.pageIds).size !== scope.pageIds.length ||
    rows.components.length !== pages.length + (book ? 1 : 0) ||
    (book !== undefined && !created.size && !scope.bookEdit)
  );
}

function nodeCommandExistingPagesInvalid(
  dto: SaveCompositionUnitDto,
  rows: SaveUnitRows,
  scope: NodeCommandScope,
  pages: CompositionComponent[],
): boolean {
  const allowed = new Set(scope.pageIds);
  const deleted = new Set(scope.deletedPageIds);
  return (
    pages.some((row) => !allowed.has(String(row.body.pageId))) ||
    deleted.size !== dto.deleteComponents.length ||
    dto.deleteComponents.some((operation) => {
      const row = rows.componentsById.get(operation.id);
      return row?.kind !== CONTENT_KIND.FLOW_PAGE || !deleted.has(String(row.body.pageId));
    }) ||
    dto.updateComponents.some((operation) => {
      const row = rows.componentsById.get(operation.id);
      return row?.kind === CONTENT_KIND.FLOW_PAGE && operation.body?.pageId !== row.body.pageId;
    })
  );
}

function nodeCommandCreatesInvalid(
  dto: SaveCompositionUnitDto,
  scope: NodeCommandScope,
  context: {
    created: ReadonlySet<string>;
    createdBooks: SaveCompositionUnitDto["createComponents"];
    createdPages: SaveCompositionUnitDto["createComponents"];
  },
): boolean {
  const { created, createdBooks, createdPages } = context;
  return (
    createdBooks.length !== (scope.createBook ? 1 : 0) ||
    dto.createComponents.length !== created.size + createdBooks.length ||
    createdPages.length !== created.size ||
    createdPages.some(
      (operation) =>
        !created.has(String(operation.body.pageId)) || operation.key !== `flow-page:${operation.body.pageId}`,
    )
  );
}

function isMapPlacement(kind: string | undefined, metadata: Record<string, unknown> | undefined): boolean {
  return kind === CONTENT_KIND.REGION || (kind === "world-point" && metadata?.worldMap === true);
}

function mapUnitInvalid(dto: SaveCompositionUnitDto, placementsById: ReadonlyMap<string, Placement>): boolean {
  return (
    (dto.questTransitions?.length ?? 0) > 0 ||
    dto.createComponents.length > 0 ||
    dto.deleteComponents.length > 0 ||
    dto.createPlacements.some((operation) => !isMapPlacement(operation.kind, operation.authoringMetadata)) ||
    dto.updatePlacements.some((operation) => {
      const row = placementsById.get(operation.id);
      return (
        !isMapPlacement(row?.kind, row?.authoringMetadata) ||
        operation.body === undefined ||
        operation.bodyPatch !== undefined ||
        operation.removeBodyKeys !== undefined ||
        operation.regionBehaviorsPatch !== undefined
      );
    }) ||
    dto.deletePlacements.some((operation) => {
      const row = placementsById.get(operation.id);
      return !isMapPlacement(row?.kind, row?.authoringMetadata);
    })
  );
}
