import { createHash } from "node:crypto";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  pageAuthoringIssues,
  projectFlowQuests,
  type PageAuthoringIssue,
  type QuestFlowAuthoringProjection,
  CONTENT_KIND,
  FLOW_BOOK_MAX_ALL_PAGES,
  FLOW_BOOK_CANVAS_LIMITS,
  inspectFlowBookGraph,
  type FlowBookBody,
  type BookPageBody,
  type BookPageComponentDetail,
  type CharacterPageComponentDetail,
  type NpcPageComponentDetail,
  type NpcPageBody,
  type FlowPageBody,
  type FlowVariablesCatalogProjection,
  type FlowVariableDetail,
  type FlowVariableSummary,
  type FlowVariableUsage,
  type FlowVariableUsagePage,
  type StoryVariableBody,
  type FlowBookNavigationProjection,
  type CompositionComponentDetail,
  projectNpcNodes,
  npcDefinitionNode,
  npcPlacementSubject,
  populationKey,
  regionRuntimeKey,
  type ConversationAuthoringProjection,
  type ConversationAuthoringContextProjection,
  type ConversationReferenceSummary,
  type StoryAuthoringResourceSummary,
  type FlowDestinationSummary,
  type FlowBookAuthoringProjection,
  type FlowBookComponentDetail,
  type FlowPageComponentDetail,
  type NpcProfileAuthoringProjection,
  type NpcProfileRosterSummary,
  type PlacementDetail,
  type ScopedFlowAuthoringProjection,
  type ServerCompositionSummary,
} from "@apeyron-engineering/shared-types";
import { populationBindingIssue, populationInhabitantLabel } from "../domain/region-population.ts";
import type { CompositionComponent } from "../database/entities/composition-component.entity.ts";
import type { Placement } from "../database/entities/placement.entity.ts";
import type { ServerComposition } from "../database/entities/server-composition.entity.ts";
import {
  FocusedAuthoringRepository,
  type NpcProfileFocusRows,
  type PlaceEntry,
} from "../database/repositories/focused-authoring.repository.ts";
import { ContentKindRegistry } from "../schemas/content-kind.registry.ts";
import {
  FlowVariableDetailQueryDto,
  FlowVariableUsageQueryDto,
  FlowVariablesQueryDto,
} from "../dtos/composition-component-page.dto.ts";
import {
  decodeCompositionComponentCursor,
  encodeCompositionComponentCursor,
} from "./composition-component-page.cursor.ts";

@Injectable()
export class FocusedAuthoringService {
  constructor(
    private readonly rows: FocusedAuthoringRepository,
    private readonly kinds: ContentKindRegistry,
  ) {}

  async conversationContext(
    compositionId: string,
    worldKey: string,
  ): Promise<ConversationAuthoringContextProjection> {
    const rows = await this.rows.readConversationContext(
      compositionId,
      worldKey,
    );
    rows.destinations.forEach((place) => this.assertCompatible(place.source));
    rows.storyResources.forEach((row) => this.assertCompatible(row));
    return {
      family: "conversation",
      composition: compositionSummary(rows.composition),
      destinations: destinationSummaries(rows.destinations),
      storyResources: storyAuthoringResources(rows.storyResources),
      revision: revisionFor([...rows.destinations.map((place) => place.source), ...rows.storyResources]),
    };
  }

  async conversation(
    compositionId: string,
    conversationId: string,
  ): Promise<ConversationAuthoringProjection> {
    const rows = await this.rows.readConversation(
      compositionId,
      conversationId,
    );
    this.assertCompatible(rows.conversation);
    rows.destinations.forEach((place) => this.assertCompatible(place.source));
    rows.storyResources.forEach((row) => this.assertCompatible(row));
    // "Dialogue - " is what the canvas names a new dialogue today; "Dialogo - " is the legacy
    // Italian prefix still stored on older conversations.
    const prefix = ["Dialogue - ", "Dialogo - "].find((candidate) => rows.conversation.label.startsWith(candidate));
    const fallbackName = prefix
      ? rows.conversation.label.slice(prefix.length).trim()
      : rows.conversation.label.trim();
    return {
      family: "conversation",
      composition: compositionSummary(rows.composition),
      conversation: componentDetail(rows.conversation),
      // Named after its title: a dialogue is no NPC's row (Sprint 154d).
      npc: { name: fallbackName || "NPC" },
      destinations: destinationSummaries(rows.destinations),
      storyResources: storyAuthoringResources(rows.storyResources),
      revision: revisionFor([rows.conversation]),
    };
  }

  async npcProfile(
    compositionId: string,
    worldKey: string,
    resourceKey?: string,
  ): Promise<NpcProfileAuthoringProjection> {
    const rows = await this.rows.readNpcProfile(
      compositionId,
      worldKey,
      resourceKey,
    );
    const npcPages = rows.npcPages.filter(({ page }) => npcPageInWorld(page, worldKey));
    const regions = rows.regions.filter((row) => inWorld(row, worldKey));
    [...npcPages.map(({ row }) => row), ...regions, ...[...rows.pageRegions, ...rows.patrolPoints].map((place) => place.source)]
      .forEach((row) => this.assertCompatible(row));
    if (rows.focus && !focusInWorld(rows.focus, worldKey)) {
      throw new NotFoundException("NPC profile not found");
    }
    if (rows.focus?.kind === "page") this.assertCompatible(rows.focus.book);
    if (rows.focus?.kind === "population") focusRevisionRows(rows.focus).forEach((row) => this.assertCompatible(row));
    return {
      family: "npc-profile",
      composition: compositionSummary(rows.composition),
      focus: npcFocus(rows.focus, resourceKey),
      roster: npcRoster(npcPages.map(({ page }) => page), regions, populationCrowds(rows.npcPages.map(({ page }) => page), regions), worldKey),
      patrol: {
        regions: [...regions, ...rows.pageRegions].map((region) => ({
          key: region.key,
          label: region.label,
          vertices: regionVertices(region),
        })),
        points: [
          ...npcPages.flatMap(({ page }) => npcPagePatrolPoints(page, worldKey)),
          ...rows.patrolPoints.map(patrolPointSummary),
        ],
      },
      revision: revisionFor(focusRevisionRows(rows.focus)),
    };
  }

  async scopedFlow(
    compositionId: string,
    ownerHandle: string,
    worldKey: string,
    requestedScope: string | undefined,
  ): Promise<ScopedFlowAuthoringProjection> {
    const rows = await this.rows.readScopedFlow(
      compositionId,
      ownerHandle,
      worldKey,
    );
    if (!inWorld(rows.focus, worldKey)) {
      throw new NotFoundException("Flow owner not found");
    }
    this.assertCompatible(rows.focus);
    rows.destinations.forEach((place) => this.assertCompatible(place.source));
    rows.storyResources.forEach((row) => this.assertCompatible(row));
    const owner = scopedOwner(rows.focus);
    if (
      requestedScope &&
      requestedScope !== "point-like" &&
      requestedScope !== owner.scope
    ) {
      throw new NotFoundException("Flow owner not found");
    }
    return {
      family: "scoped-flow",
      composition: compositionSummary(rows.composition),
      focus: placementDetail(rows.focus),
      owner,
      flow: recordValue(rows.focus.body.flow),
      conversations: conversationSummaries(rows.conversations),
      destinations: destinationSummaries(rows.destinations),
      storyResources: storyAuthoringResources(rows.storyResources),
      revision: revisionFor([rows.focus]),
    };
  }

  async flowBook(
    compositionId: string,
    pageId?: string,
  ): Promise<FlowBookAuthoringProjection> {
    const rows = await this.rows.readFlowBook(compositionId, pageId);
    if (rows.book) this.assertCompatible(rows.book);
    if (rows.page) this.assertCompatible(rows.page);
    const book = rows.book?.body as FlowBookBody | undefined;
    const pages = rows.pages.map((row) => {
      this.assertCompatible(row);
      return this.kinds.projectStored(row.kind, row.schemaVersion, row.body)
        .body as BookPageBody;
    });
    const graph = inspectFlowBookGraph(
      book ?? { schemaVersion: 1, chapters: [], pages: [] },
      pages,
      rows.storyResources,
    );
    if (
      rows.pages.length > FLOW_BOOK_MAX_ALL_PAGES ||
      rows.pages.some(
        (entry) =>
          Array.isArray(entry.body.nodes) &&
          entry.body.nodes.length > FLOW_BOOK_CANVAS_LIMITS.nodes,
      ) ||
      graph.diagnostics.some(
        (issue) => issue.code === "flow-book.graph-limit-exceeded",
      )
    ) {
      throw new BadRequestException(
        "The Flow Book exceeds the Variable index limits.",
      );
    }
    return {
      family: "flow-book",
      nodeIndex: graph.nodeIndex,
      referenceDiagnostics: graph.diagnostics,
      nodeReferences: graph.references,
      storyResources: storyAuthoringResources(rows.storyResources),
      composition: compositionSummary(rows.composition),
      book: rows.book
        ? (componentDetail(rows.book) as unknown as FlowBookComponentDetail)
        : null,
      page: rows.page
        ? ({
            ...componentDetail(rows.page),
            ...this.kinds.projectStored(
              rows.page.kind,
              rows.page.schemaVersion,
              rows.page.body,
            ),
          } as unknown as BookPageComponentDetail)
        : null,
      revision: revisionFor(
        [rows.book, rows.page].filter(
          (row): row is CompositionComponent => row !== null,
        ),
      ),
    };
  }

  /** What still keeps the given pages from working in the game, judged against the whole Flow Book. */
  async pageIssues(
    compositionId: string,
    pageIds: readonly string[],
  ): Promise<PageAuthoringIssue[]> {
    const rows = await this.rows.readFlowBookContents(compositionId);
    const pages = rows.pages.map((row) => {
      this.assertCompatible(row);
      return this.kinds.projectStored(row.kind, row.schemaVersion, row.body)
        .body as BookPageBody;
    });
    return pageAuthoringIssues(pages, pageIds);
  }

  async questFlow(
    compositionId: string,
    mode?: "guided",
  ): Promise<QuestFlowAuthoringProjection> {
    const rows = await this.rows.readFlowBook(compositionId);
    const details = rows.pages.map(
      (row) =>
        ({
          ...componentDetail(row),
          ...this.kinds.projectStored(row.kind, row.schemaVersion, row.body),
        }) as BookPageComponentDetail,
    );
    // Every page may contain Quest nodes alongside other families.
    const pages = details as FlowPageComponentDetail[];
    const characterPages: CharacterPageComponentDetail[] = [];
    const book = rows.book
      ? (componentDetail(rows.book) as FlowBookComponentDetail)
      : null;
    const graph = inspectFlowBookGraph(
      book?.body ?? { schemaVersion: 1, chapters: [], pages: [] },
      details.map((detail) => detail.body),
      rows.storyResources,
    );
    if (
      graph.diagnostics.some(
        (issue) => issue.code === "flow-book.graph-limit-exceeded",
      )
    )
      throw new BadRequestException(
        "The Flow Book exceeds the Quest projection limits.",
      );
    const advancedQuestKeys = Array.isArray(
      book?.authoringMetadata.advancedQuestKeys,
    )
      ? book.authoringMetadata.advancedQuestKeys.filter(
          (key): key is string => typeof key === "string",
        )
      : [];
    const quests = projectFlowQuests(
      pages.map((page) => page.body),
      advancedQuestKeys,
    );
    return {
      book,
      pages,
      characterPages,
      quests:
        mode === "guided"
          ? quests.filter((quest) => quest.mode === "simple")
          : quests,
      storyResources: storyAuthoringResources(rows.storyResources),
      variables: rows.storyResources
        .filter((row) => row.kind === CONTENT_KIND.VARIABLE)
        .map(componentDetail),
    };
  }

  async flowBookNavigation(
    compositionId: string,
  ): Promise<FlowBookNavigationProjection> {
    const rows = await this.rows.readFlowBookNavigation(compositionId);
    if (rows.book) this.assertCompatible(rows.book);
    const book = rows.book
      ? (componentDetail(rows.book) as FlowBookComponentDetail)
      : null;
    return {
      family: "flow-book",
      destination: "navigation",
      book,
      revision: revisionFor(
        [rows.book].filter((row): row is CompositionComponent => row !== null),
      ),
    };
  }

  async flowVariables(
    compositionId: string,
    query: FlowVariablesQueryDto,
  ): Promise<FlowVariablesCatalogProjection> {
    return this.flowVariableCatalog(compositionId, query);
  }

  async flowVariableDetail(
    id: string,
    query: FlowVariableDetailQueryDto,
  ): Promise<FlowVariableDetail> {
    const rows = await this.rows.readFlowVariable(id);
    this.assertCompatible(rows.variable);
    const projected = this.kinds.projectStored(
      rows.variable.kind,
      rows.variable.schemaVersion,
      rows.variable.body,
    );
    const book = rows.book?.body as FlowBookBody | undefined;
    const pages = rows.pages.map(
      (row) =>
        this.kinds.projectStored(row.kind, row.schemaVersion, row.body)
          .body as FlowPageBody,
    );
    const graph = inspectFlowBookGraph(
      book ?? { schemaVersion: 1, chapters: [], pages: [] },
      pages,
      rows.storyResources,
    );
    const usages = [
      ...graph.variableUsages,
      ...rows.outsideVariableUsages,
    ].filter((usage) => usage.variableKey === rows.variable.key);
    const readers = usages.filter((usage) => usage.access === "read");
    const writers = usages.filter((usage) => usage.access === "write");
    const incompatibleUsages = graph.diagnostics.filter(
      (issue) => issue.details?.variableKey === rows.variable.key,
    );
    const generatedByObjective = isRecord(
      rows.variable.authoringMetadata.generatedByObjective,
    )
      ? stringValue(
          rows.variable.authoringMetadata.generatedByObjective.objectiveNodeId,
        )
      : null;
    const origin = generatedByObjective
      ? usages.find(
          (usage) =>
            usage.nodeId === generatedByObjective && !usage.authoredResource,
        )
      : undefined;
    const detail: FlowVariableDetail = {
      ...componentDetail(rows.variable),
      body: projected.body as FlowVariableDetail["body"],
      kind: rows.variable.kind as FlowVariableDetail["kind"],
      ...(origin ? { origin } : {}),
      compatibility: {
        readers: readers.length,
        writers: writers.length,
        incompatibleUsages,
      },
    };
    if (query.includeUsages) {
      const filtered = query.usageAccess
        ? usages.filter((usage) => usage.access === query.usageAccess)
        : usages;
      const ordered = [...filtered].sort(compareVariableUsage);
      const after = decodeVariableUsageCursor(query.usageCursor);
      const start = after
        ? ordered.findIndex((usage) => compareVariableUsage(usage, after) > 0)
        : 0;
      const visible = ordered.slice(
        start < 0 ? ordered.length : start,
        (start < 0 ? ordered.length : start) + query.usageLimit,
      );
      const tail = visible.at(-1);
      detail.usages = {
        items: visible,
        total: ordered.length,
        nextCursor:
          ordered.length >
            (start < 0 ? ordered.length : start) + visible.length && tail
            ? encodeVariableUsageCursor(tail)
            : null,
      };
    }
    return detail;
  }

  async flowVariableUsages(
    id: string,
    query: FlowVariableUsageQueryDto,
  ): Promise<FlowVariableUsagePage> {
    const detail = await this.flowVariableDetail(id, {
      focused: true,
      includeUsages: true,
      usageAccess: query.usageAccess,
      usageLimit: query.usageLimit,
      usageCursor: query.usageCursor,
    });
    return (
      detail.usages ?? {
        items: [],
        nextCursor: null,
        total: 0,
      }
    );
  }

  private async flowVariableCatalog(
    compositionId: string,
    query: FlowVariablesQueryDto,
  ): Promise<FlowVariablesCatalogProjection> {
    const rows = await this.rows.readFlowVariableCatalog(compositionId, {
      compositionId,
      kind: [CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE],
      search: query.search,
      type: query.type,
      limit: query.limit,
      after: decodeCompositionComponentCursor(query.cursor),
    });
    rows.variables.forEach((row) => this.assertCompatible(row));
    const visible = rows.variables.slice(0, query.limit);
    const tail = visible.at(-1);
    return {
      family: "flow-book",
      destination: "variables",
      items: visible.map((row) => ({ variable: variableSummary(row) })),
      nextCursor:
        rows.variables.length > query.limit && tail
          ? encodeCompositionComponentCursor({
              label: tail.label.toLowerCase(),
              id: tail.id,
            })
          : null,
      revision: revisionFor(rows.variables),
    };
  }

  private assertCompatible(row: CompositionComponent | Placement): void {
    const current = this.kinds.get(row.kind).schemaVersion;
    if (row.schemaVersion !== current) {
      throw new BadRequestException(
        `The resource "${row.label}" has an unsupported saved version (${row.schemaVersion}). Available version: ${current}.`,
      );
    }
  }
}

function compositionSummary(row: ServerComposition): ServerCompositionSummary {
  return {
    id: row.id,
    serverId: row.serverId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function detailBase(row: CompositionComponent | Placement) {
  return {
    id: row.id,
    kind: row.kind,
    key: row.key,
    label: row.label,
    schemaVersion: row.schemaVersion,
    lockVersion: row.lockVersion,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    body: row.body as StoryVariableBody,
    authoringMetadata: row.authoringMetadata,
    diagnostics: [],
  };
}

function componentDetail(
  row: CompositionComponent,
): CompositionComponentDetail {
  return { ...detailBase(row), compositionId: row.compositionId };
}

function placementDetail(row: Placement): PlacementDetail {
  return {
    ...detailBase(row),
    compositionId: row.compositionId,
    scenarioDraftId: row.scenarioDraftId,
    definitionId: row.definitionId,
  };
}

function destinationSummaries(places: readonly PlaceEntry[]): FlowDestinationSummary[] {
  return places.flatMap((row) => {
    const kind = row.body.kind;
    if (kind !== "poi" && kind !== "spawn") return [];
    return [
      {
        kind: kind === "spawn" ? ("spawn" as const) : ("world-point" as const),
        key: stringValue(row.body.key) ?? row.key,
        label: stringValue(row.body.label) ?? row.label,
      },
    ];
  });
}

function propertyText(value: unknown): string | null {
  const property = recordValue(value);
  return property?.type === "text" ? stringValue(property.value) : null;
}

function patrolPointSummary(
  row: PlaceEntry,
): NpcProfileAuthoringProjection["patrol"]["points"][number] {
  return {
    key: stringValue(row.body.key) ?? row.key,
    label: stringValue(row.body.label) ?? row.label,
    kind: row.body.kind === "spawn" ? "spawn" : "world-point",
    x: numberValue(row.body.x) ?? 0,
    z: numberValue(row.body.z) ?? 0,
  };
}

function conversationSummaries(
  rows: CompositionComponent[],
): ConversationReferenceSummary[] {
  return rows.flatMap((row) =>
    row.key.startsWith("conversation:")
      ? [{ id: row.key.slice("conversation:".length), title: row.label }]
      : [],
  );
}

function storyAuthoringResources(
  rows: CompositionComponent[],
): StoryAuthoringResourceSummary[] {
  return rows.flatMap((row) => {
    const type = stringValue(row.body.type);
    const scope = stringValue(row.body.scope);
    if (
      !["boolean", "integer", "decimal", "enum"].includes(type ?? "") ||
      (scope !== "player" && scope !== "server")
    )
      return [];
    const constraints = recordValue(row.body.constraints);
    const enumValues = Array.isArray(constraints?.values)
      ? constraints.values.filter(
          (value): value is string => typeof value === "string",
        )
      : undefined;
    return [
      {
        key: row.key,
        label: row.label,
        updatedAt: row.updatedAt.toISOString(),
        kind: row.kind === CONTENT_KIND.VARIABLE ? "variable" : "external",
        type: type as StoryAuthoringResourceSummary["type"],
        scope,
        ...(typeof row.body.publicAlias === "string"
          ? { publicAlias: row.body.publicAlias }
          : {}),
        ...(enumValues ? { enumValues } : {}),
      },
    ];
  });
}

function npcFocus(
  focus: NpcProfileFocusRows,
  requestedResourceKey?: string,
): NpcProfileAuthoringProjection["focus"] {
  if (!focus) return null;
  if (focus.kind === "page") {
    return {
      kind: "page",
      subjectNodeId: focus.subjectNodeId,
      resourceKey: requestedResourceKey ?? `node:${focus.subjectNodeId}`,
      page: componentDetail(focus.page) as unknown as NpcPageComponentDetail,
      book: componentDetail(focus.book) as unknown as FlowBookComponentDetail,
    };
  }
  return {
    kind: "population",
    resourceKey:
      requestedResourceKey ?? `${focus.moduleId}#${focus.inhabitantIndex}`,
    region: placementDetail(focus.region),
    moduleId: focus.moduleId,
    inhabitantIndex: focus.inhabitantIndex,
    page: focus.page ? componentDetail(focus.page) as unknown as NpcPageComponentDetail : null,
    book: focus.book ? componentDetail(focus.book) as unknown as FlowBookComponentDetail : null,
  };
}

function npcRoster(
  npcPages: NpcPageBody[],
  regions: Placement[],
  crowds: ReadonlyMap<string, Record<string, unknown>>,
  worldKey: string,
): NpcProfileRosterSummary[] {
  const population = regions.flatMap((region) =>
    populationInhabitants(region, crowds).map((inhabitant) => ({
      resourceKey: `${inhabitant.moduleId}#${inhabitant.inhabitantIndex}`,
      kind: "population" as const,
      label: inhabitant.label,
      groupLabel: region.label,
    })),
  );
  const pages = npcPages.flatMap((page) => {
    const characters = page.nodes.filter((node) => node.nodeType === "npc");
    const pageResourceKey = characters.length === 1 ? `page:${page.pageId}` : undefined;
    return characters.filter((node) => npcPageInWorld(page, worldKey, node.id)).map((node) => ({
      resourceKey: `node:${node.id}`,
      ...(pageResourceKey ? { pageResourceKey } : {}),
      kind: "page" as const,
      label: npcPageLabel(page, node.id),
      groupLabel: npcPagePlacements(page).some((placement) => npcPlacementSubject(page, placement.id)?.id === node.id) ? "On the map" : "No position",
    }));
  });
  return [...population, ...pages];
}

/**
 * The crowds population pages own, by the Region module each binds (`populationKey`), counting only
 * bindings capture honours. Read from every page, not the world's: a crowd page stands in no world
 * of its own, its Region does.
 */
function populationCrowds(pages: readonly NpcPageBody[], regions: readonly Placement[]): Map<string, Record<string, unknown>> {
  const projected = projectNpcNodes(pages);
  if (!projected.ok) return new Map();
  return new Map(projected.rows.populations
    .filter((binding) => !populationBindingIssue(binding, regions))
    .map((binding) => [populationKey(binding), binding.crowd]));
}

function focusRevisionRows(
  focus: NpcProfileFocusRows,
): Array<CompositionComponent | Placement> {
  if (!focus) return [];
  return focus.kind === "page" ? [focus.page, focus.book] : [focus.region, focus.page, focus.book].filter((row) => row !== null);
}

function focusInWorld(focus: NpcProfileFocusRows, worldKey: string): boolean {
  if (!focus) return true;
  return focus.kind === "page"
    ? npcPageInWorld(focus.page.body as NpcPageBody, worldKey, focus.subjectNodeId)
    : inWorld(focus.region, worldKey);
}

function npcPagePlacements(page: NpcPageBody) {
  return page.nodes.filter((node) => node.nodeType === "placement");
}

/**
 * An NPC page stands in the worlds its placements name; one not placed yet is listed in every world.
 * A population's crowd is in none: it is edited on its page, not on the profile screen (Sprint 154e-3).
 */
function npcPageInWorld(page: NpcPageBody, worldKey: string, subjectNodeId?: string): boolean {
  return page.nodes.some((subject) => {
    if (subject.nodeType !== "npc" || (subjectNodeId && subject.id !== subjectNodeId)) return false;
    const placements = npcPagePlacements(page).filter((node) => npcPlacementSubject(page, node.id)?.id === subject.id);
    return placements.length === 0 || placements.some((node) => node.config.world === worldKey);
  });
}

/** What an NPC page's character is called: its definition's name, else its identity property, else its node's label. */
function npcPageLabel(page: NpcPageBody, subjectNodeId?: string): string {
  const character = npcDefinitionNode(page, subjectNodeId);
  const definition = recordValue(character?.config.definition);
  return stringValue(definition?.name)
    ?? propertyText(recordValue(definition?.properties)?.["theatron:npc.identity.name"])
    ?? stringValue(character?.config.label)
    ?? "NPC";
}

function npcPagePatrolPoints(page: NpcPageBody, worldKey: string): NpcProfileAuthoringProjection["patrol"]["points"] {
  return npcPagePlacements(page).filter((node) => node.config.world === worldKey).map((node) => {
    const position = recordValue(node.config.position);
    return {
      key: stringValue(node.config.key) ?? String(node.config.resourceKey),
      label: npcPageLabel(page, npcPlacementSubject(page, node.id)?.id),
      kind: "npc" as const,
      x: numberValue(position?.x) ?? 0,
      z: numberValue(position?.z) ?? 0,
    };
  });
}

/** A scoped flow's owner: a Region, a point or a spawn. An NPC acts from its page (Sprint 154e-3c). */
function scopedOwner(focus: Placement): ScopedFlowAuthoringProjection["owner"] {
  if (focus.kind === CONTENT_KIND.REGION) {
    return { scope: "region", key: focus.key, label: focus.label };
  }
  const scope = focus.body.kind === "spawn" ? "spawn" : "point";
  return { scope, key: focus.key, label: focus.label };
}

/** A Region's inhabitants, named by their profiles — a population page's crowd's, when one owns the module (Sprint 154e-3b). */
function populationInhabitants(region: Placement, crowds: ReadonlyMap<string, Record<string, unknown>>): Array<{
  moduleId: string;
  inhabitantIndex: number;
  label: string;
}> {
  return populationModules(region).flatMap((module) => {
    const count = Math.max(
      0,
      Math.floor(numberValue(module.config.count) ?? 0),
    );
    const profiles = crowds.get(populationKey({ region: regionRuntimeKey(region), module: module.id }))?.inhabitants ?? module.config.inhabitants;
    return Array.from({ length: count }, (_, inhabitantIndex) => ({
      moduleId: module.id,
      inhabitantIndex,
      label: populationInhabitantLabel(region.label, profiles, inhabitantIndex),
    }));
  });
}

function populationModules(
  region: Placement,
): Array<{ id: string; config: Record<string, unknown> }> {
  return Array.isArray(region.body.modules)
    ? region.body.modules.flatMap((value) =>
        isRecord(value) &&
        value.type === "population" &&
        typeof value.id === "string" &&
        isRecord(value.config)
          ? [{ id: value.id, config: value.config }]
          : [],
      )
    : [];
}

function regionVertices(region: { body: Record<string, unknown> }): Array<{ x: number; z: number }> {
  const shape = recordValue(region.body.shape);
  return Array.isArray(shape?.vertices)
    ? shape.vertices.flatMap((value) =>
        isRecord(value) &&
        typeof value.x === "number" &&
        typeof value.z === "number"
          ? [{ x: value.x, z: value.z }]
          : [],
      )
    : [];
}

function inWorld(row: Placement, worldKey: string): boolean {
  return (
    (stringValue(row.body.worldKey) ??
      stringValue(row.body.world) ??
      "world") === worldKey
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function revisionFor(rows: Array<CompositionComponent | Placement>): string {
  const identity = rows
    .map((row) => ({
      id: row.id,
      lockVersion: row.lockVersion,
      updatedAt: row.updatedAt.toISOString(),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

function variableSummary(row: CompositionComponent): FlowVariableSummary {
  return {
    id: row.id,
    compositionId: row.compositionId,
    kind: row.kind as FlowVariableSummary["kind"],
    key: row.key,
    label: row.label,
    schemaVersion: row.schemaVersion,
    lockVersion: row.lockVersion,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    body: row.body as FlowVariableSummary["body"],
    authoringMetadata: row.authoringMetadata,
  };
}

interface VariableUsageCursor {
  label: string;
  id: string;
}

function variableUsagePosition(
  value: FlowVariableUsage | VariableUsageCursor,
): VariableUsageCursor {
  if ("nodeId" in value) {
    return {
      label:
        `${value.chapterLabel ?? ""}/${value.pageLabel}/${value.nodeLabel}`.toLocaleLowerCase(
          "it",
        ),
      id: `${value.authoredResource?.id ?? value.pageId}:${value.nodeId}:${value.access}`,
    };
  }
  return value;
}

function compareVariableUsage(
  left: FlowVariableUsage | VariableUsageCursor,
  right: FlowVariableUsage | VariableUsageCursor,
): number {
  const leftPosition = variableUsagePosition(left);
  const rightPosition = variableUsagePosition(right);
  return (
    leftPosition.label.localeCompare(rightPosition.label) ||
    leftPosition.id.localeCompare(rightPosition.id)
  );
}

function encodeVariableUsageCursor(usage: FlowVariableUsage): string {
  return Buffer.from(
    JSON.stringify({ v: 1, ...variableUsagePosition(usage) }),
    "utf8",
  ).toString("base64url");
}

function decodeVariableUsageCursor(value?: string): VariableUsageCursor | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    if (
      parsed.v !== 1 ||
      typeof parsed.label !== "string" ||
      parsed.label.length > 512 ||
      typeof parsed.id !== "string" ||
      parsed.id.length > 512
    )
      throw new Error("Malformed cursor");
    return { label: parsed.label, id: parsed.id };
  } catch {
    throw new BadRequestException("Invalid Variable usage cursor.");
  }
}
