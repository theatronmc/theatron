import {
  npcPageName,
  partitionBookPages,
  type BookPageBody,
  type BookPageComponentDetail,
  type CreateCompositionComponentInput,
  type FlowBookAuthoringProjection,
  type FlowBookBody,
  type FlowBookComponentDetail,
  type FlowPageBody,
  type FlowPageComponentDetail,
  type QuestFlowAuthoringProjection,
} from "@apeyron-engineering/shared-types";
import { includeGeneratedQuestPageNames } from "./flow-quest-names";
import { FlowBookSessionError } from "@/features/studio-flow/domain/flow-book-session-error";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/public";

export interface FlowBookAuthoringSnapshot {
  questProjection?: QuestFlowAuthoringProjection;
  storyResources?: NonNullable<FlowBookAuthoringProjection["storyResources"]>;
  nodeIndex?: FlowBookAuthoringProjection["nodeIndex"];
  referenceDiagnostics?: FlowBookAuthoringProjection["referenceDiagnostics"];
  nodeReferences?: FlowBookAuthoringProjection["nodeReferences"];
  compositionId: string;
  revision: string;
  book: FlowBookComponentDetail | null;
  page: BookPageComponentDetail | null;
}

export function gameplayPageDetail(detail: BookPageComponentDetail | null | undefined): FlowPageComponentDetail | null {
  const body = gameplayBody(detail?.body);
  return detail && body ? { ...detail, body } : null;
}

function gameplayBody(body: BookPageBody | undefined): FlowPageBody | undefined {
  return body as FlowPageBody | undefined;
}

export function flowBookProjectionToSnapshot(
  projection: FlowBookAuthoringProjection,
  questProjection?: QuestFlowAuthoringProjection,
): FlowBookAuthoringSnapshot {
  return {
    questProjection: questProjection ? structuredClone(questProjection) : undefined,
    storyResources: structuredClone(projection.storyResources ?? []),
    nodeIndex: structuredClone(projection.nodeIndex),
    referenceDiagnostics: structuredClone(projection.referenceDiagnostics),
    nodeReferences: structuredClone(projection.nodeReferences),
    compositionId: projection.composition.id,
    revision: projection.revision,
    book: structuredClone(projection.book),
    page: structuredClone(projection.page),
  };
}

export function flowBookSaveInputs(
  snapshot: FlowBookAuthoringSnapshot,
  book: FlowBookBody,
  page: BookPageBody | null,
  options?: {
    save?: "book";
    createdPages?: BookPageBody[];
    deletedPages?: BookPageComponentDetail[];
    renamedPageIds?: string[];
    createComponents?: CreateCompositionComponentInput[];
  },
): CompositionSaveUnitInput[] {
  const bookSave = saveInput({
    type: "flow-book",
    resourceKey: "server:flow-book",
    existing: snapshot.book,
    create: {
      kind: "flow-book",
      key: "server:flow-book",
      label: "Flow Book",
      body: structuredClone(book),
      schemaVersion: 1,
    },
  });
  if (options?.save === "book") {
    bookSave.createComponents.push(
      ...(options.createdPages ?? []).map((createdPage) => {
        const label = book.pages.find((entry) => entry.id === createdPage.pageId)?.label ?? "New page";
        return {
          kind: "flow-page" as const,
          key: `flow-page:${createdPage.pageId}`,
          label,
          body: structuredClone(createdPage),
          schemaVersion: 1,
          ...(npcPageName(createdPage) === label ? { authoringMetadata: { generatedName: true } } : {}),
        };
      }),
    );
    bookSave.deleteComponents.push(
      ...(options.deletedPages ?? []).map((deletedPage) => ({
        id: deletedPage.id,
        expectedLockVersion: deletedPage.lockVersion,
      })),
    );
    for (const pageId of options.renamedPageIds ?? []) {
      const previous =
        [...(snapshot.questProjection?.pages ?? []), ...(snapshot.questProjection?.characterPages ?? [])].find(
          (entry) => entry.body.pageId === pageId,
        ) ?? (snapshot.page?.body.pageId === pageId ? snapshot.page : undefined);
      const renamedLabel = book.pages.find((entry) => entry.id === pageId)?.label;
      if (
        !previous ||
        renamedLabel === undefined ||
        (options.deletedPages ?? []).some((entry) => entry.id === previous.id) ||
        snapshot.book?.body.pages.find((entry) => entry.id === pageId)?.label === renamedLabel
      )
        continue;
      bookSave.updateComponents.push({
        id: previous.id,
        input: {
          expectedLockVersion: previous.lockVersion,
          label: renamedLabel,
          ...(previous.authoringMetadata?.generatedName === true
            ? { authoringMetadata: { ...previous.authoringMetadata, generatedName: false } }
            : {}),
        },
      });
    }
    bookSave.createComponents.push(...structuredClone(options.createComponents ?? []));
    return [bookSave];
  }
  if (!page) return [];
  const pageKey = `flow-page:${page.pageId}`;
  const pageSave = saveInput({
    type: "flow-page",
    resourceKey: pageKey,
    existing: snapshot.page,
    create: {
      kind: "flow-page",
      key: pageKey,
      label: book.pages.find((entry) => entry.id === page.pageId)?.label ?? "Page 1",
      body: structuredClone(page),
      schemaVersion: 1,
    },
  });
  pageSave.createComponents.push(...structuredClone(options?.createComponents ?? []));
  if (!snapshot.book && !snapshot.page) {
    bookSave.createComponents.push(...pageSave.createComponents);
    return [bookSave];
  }
  if (snapshot.questProjection)
    includeGeneratedQuestPageNames(pageSave, snapshot.questProjection, partitionBookPages([page]).flowPages);
  return [pageSave];
}

/** Move a gameplay node and remove its incident edges, which are page-local. */
export function flowNodeMoveInput(
  nodeId: string,
  source: FlowBookAuthoringSnapshot,
  destination: FlowBookAuthoringSnapshot,
): CompositionSaveUnitInput {
  const fromBody = gameplayBody(source.page?.body);
  const toBody = gameplayBody(destination.page?.body);
  const node = fromBody?.nodes.find((entry) => entry.id === nodeId);
  if (
    !source.page ||
    !destination.page ||
    !fromBody ||
    !toBody ||
    !node ||
    fromBody.pageId === toBody.pageId ||
    source.compositionId !== destination.compositionId ||
    toBody.nodes.some((entry) => entry.id === nodeId)
  ) {
    throw new FlowBookSessionError("invalidMove", "The node can’t be moved there.");
  }
  const { page: from } = source;
  const { page: to } = destination;
  return {
    unit: { type: "flow-node-move", resourceKey: `flow-node:${nodeId}` },
    createComponents: [],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [],
    deletePlacements: [],
    updateComponents: [
      {
        id: from.id,
        input: {
          expectedLockVersion: from.lockVersion,
          schemaVersion: 1,
          body: structuredClone({
            ...fromBody,
            nodes: fromBody.nodes.filter((entry) => entry.id !== nodeId),
            edges: fromBody.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
          }),
        },
      },
      {
        id: to.id,
        input: {
          expectedLockVersion: to.lockVersion,
          schemaVersion: 1,
          body: structuredClone({ ...toBody, nodes: [...toBody.nodes, node] }),
        },
      },
    ],
  };
}

function saveInput(input: {
  type: "flow-book" | "flow-page";
  resourceKey: string;
  existing: FlowBookComponentDetail | BookPageComponentDetail | null;
  create: CompositionSaveUnitInput["createComponents"][number];
}): CompositionSaveUnitInput {
  return {
    unit: { type: input.type, resourceKey: input.resourceKey },
    createComponents: input.existing ? [] : [input.create],
    updateComponents: input.existing
      ? [
          {
            id: input.existing.id,
            input: {
              label: input.create.label,
              body: structuredClone(input.create.body),
              ...(input.type === "flow-page"
                ? { authoringMetadata: structuredClone(input.existing.authoringMetadata) }
                : {}),
              expectedLockVersion: input.existing.lockVersion,
              schemaVersion: 1,
            },
          },
        ]
      : [],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [],
    deletePlacements: [],
  };
}
