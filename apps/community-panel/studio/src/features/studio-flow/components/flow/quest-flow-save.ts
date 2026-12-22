import { useTranslations } from "next-intl";
import {
  createQuestFlowPage,
  projectQuestRewardChain,
  updateQuestFlowPages,
  projectFlowQuests,
  type CreateCompositionComponentInput,
  type FlowQuestDraft,
  type ProjectedFlowQuest,
  type QuestFlowAuthoringProjection,
} from "@apeyron-engineering/shared-types";
import { includeGeneratedQuestPageNames } from "@/features/studio-flow/codec/flow-quest-names";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/public";

export type QuestFlowSaveErrorReason =
  | "selectSaved"
  | "pageUnavailableDelete"
  | "pageUnavailableSave"
  | "spreadAcrossPages"
  | "sharedReferences"
  | "sharedConnections"
  | "advancedInFlow";

export class QuestFlowSaveError extends Error {
  constructor(
    readonly reason: QuestFlowSaveErrorReason,
    message: string,
  ) {
    super(message);
    this.name = "QuestFlowSaveError";
  }
}

export function useQuestFlowSaveErrorText(): (error: unknown) => string | undefined {
  const t = useTranslations("FlowInspectorQuest");
  return (error) => (error instanceof QuestFlowSaveError ? t(`saveErrors.${error.reason}`) : undefined);
}

/** Capture the loaded projection when editing starts, so concurrent writes remain conflicts. */
export interface QuestFlowSelection {
  projection: QuestFlowAuthoringProjection;
  quest: ProjectedFlowQuest | null;
  pageId: string;
  nodeId: string;
  questKey: string;
}

/** Remove only the canonical Quest subgraph, keeping unrelated Page content intact. */
export function questFlowDeleteInput(selection: QuestFlowSelection): CompositionSaveUnitInput {
  const { projection, quest, pageId, nodeId } = selection;
  if (!quest) throw new QuestFlowSaveError("selectSaved", "Select a saved Quest before deleting it.");
  const page = projection.pages.find((entry) => entry.body.pageId === pageId);
  const pages = projection.pages.map((entry) => structuredClone(entry.body));
  const rootPage = pages.find((entry) => entry.pageId === pageId);
  if (!page || !rootPage)
    throw new QuestFlowSaveError(
      "pageUnavailableDelete",
      "The Quest’s page is not available. Reload before deleting it.",
    );
  const owned = new Set<string>([nodeId]);
  for (const candidate of pages.flatMap((entry) => entry.nodes)) {
    if (candidate.nodeType.startsWith("objective.") && candidate.config.questRef === nodeId) owned.add(candidate.id);
  }
  for (const rewardId of projectQuestRewardChain(pages, pageId, nodeId).nodeIds) owned.add(rewardId);
  const managedGroups = new Set(
    rootPage.edges
      .filter((edge) => edge.target === nodeId && edge.targetPort === "completedWhen")
      .map((edge) => rootPage.nodes.find((candidate) => candidate.id === edge.source))
      .filter(
        (candidate): candidate is (typeof rootPage.nodes)[number] =>
          candidate?.nodeType === "condition.all" && candidate.config.managedQuestRef === nodeId,
      )
      .map((candidate) => candidate.id),
  );
  for (const groupId of managedGroups) {
    owned.add(groupId);
    for (const edge of rootPage.edges.filter(
      (candidate) => candidate.target === groupId && candidate.targetPort === "conditions",
    )) {
      const candidate = rootPage.nodes.find((node) => node.id === edge.source);
      if (candidate?.nodeType === "condition.objective-completed" && owned.has(String(candidate.config.objectiveRef)))
        owned.add(candidate.id);
    }
  }
  const ownerPages = pages.filter((entry) => entry.nodes.some((candidate) => owned.has(candidate.id)));
  if (ownerPages.length !== 1 || ownerPages[0]?.pageId !== pageId)
    throw new QuestFlowSaveError(
      "spreadAcrossPages",
      "The Quest uses nodes spread across several Pages. Remove it from the Flow to keep the references intact.",
    );
  for (const candidate of pages.flatMap((entry) => entry.nodes)) {
    if (owned.has(candidate.id)) continue;
    if (containsNodeReference(candidate.config, owned))
      throw new QuestFlowSaveError(
        "sharedReferences",
        "The Quest contains shared references. Remove it from the Flow after fixing them.",
      );
  }
  const outgoing = pages
    .flatMap((entry) => entry.edges)
    .filter((edge) => owned.has(edge.source) && !owned.has(edge.target));
  if (outgoing.length)
    throw new QuestFlowSaveError(
      "sharedConnections",
      "The Quest has shared connections. Remove it from the Flow after fixing them.",
    );
  rootPage.nodes = rootPage.nodes.filter((candidate) => !owned.has(candidate.id));
  rootPage.edges = rootPage.edges.filter((edge) => !owned.has(edge.source) && !owned.has(edge.target));
  return {
    unit: { type: "flow-page", resourceKey: `flow-page:${pageId}` },
    createComponents: [],
    updateComponents: [
      {
        id: page.id,
        input: { expectedLockVersion: page.lockVersion, schemaVersion: page.schemaVersion, body: rootPage },
      },
    ],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [],
    deletePlacements: [],
  };
}

function containsNodeReference(value: unknown, ids: ReadonlySet<string>): boolean {
  if (typeof value === "string") return ids.has(value);
  if (Array.isArray(value)) return value.some((entry) => containsNodeReference(entry, ids));
  if (value && typeof value === "object")
    return Object.values(value).some((entry) => containsNodeReference(entry, ids));
  return false;
}

export function questFlowSaveInput(selection: QuestFlowSelection, body: FlowQuestDraft): CompositionSaveUnitInput {
  const { projection, quest, pageId, nodeId, questKey } = selection;
  const input: CompositionSaveUnitInput = {
    unit: { type: "quest-flow", resourceKey: questKey },
    createComponents: [],
    updateComponents: [],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [],
    deletePlacements: [],
  };
  if (quest) {
    if (quest.mode === "advanced")
      throw new QuestFlowSaveError("advancedInFlow", "This advanced Quest is edited in the Flow.");
    const page = projection.pages.find((candidate) => candidate.body.pageId === quest.pageId);
    if (!page)
      throw new QuestFlowSaveError("pageUnavailableSave", "The Quest’s page is not available. Reload before saving.");
    const edited = updateQuestFlowPages(
      projection.pages.map((entry) => entry.body),
      nodeId,
      body,
    );
    for (const changed of edited.pages) {
      const previous = projection.pages.find((entry) => entry.body.pageId === changed.pageId);
      if (!previous)
        throw new QuestFlowSaveError("pageUnavailableSave", "The Quest’s page is not available. Reload before saving.");
      if (JSON.stringify(previous.body) !== JSON.stringify(changed))
        input.updateComponents.push({
          id: previous.id,
          input: { expectedLockVersion: previous.lockVersion, schemaVersion: previous.schemaVersion, body: changed },
        });
    }
    includeGeneratedQuestPageNames(input, projection, edited.pages);
    includeGeneratedVariables(input, projection, edited.generatedVariables);
    return input;
  }
  const book = structuredClone(projection.book?.body ?? { schemaVersion: 1 as const, chapters: [], pages: [] });
  let chapter = book.chapters.find((entry) => entry.label === "Quest");
  if (!chapter) {
    chapter = { id: crypto.randomUUID(), label: "Quest" };
    book.chapters.push(chapter);
  }
  const label = body.title.trim() || "New Quest";
  book.pages.push({ id: pageId, label, chapterId: chapter.id });
  if (projection.book)
    input.updateComponents.push({
      id: projection.book.id,
      input: { expectedLockVersion: projection.book.lockVersion, schemaVersion: 1, body: book },
    });
  else
    input.createComponents.push({
      kind: "flow-book",
      key: "server:flow-book",
      label: "Flow Book",
      schemaVersion: 1,
      body: book,
    });
  const createdPage = createQuestFlowPage({ pageId, nodeId, questKey, body });
  const createdQuest = projectFlowQuests([createdPage])[0];
  if (!createdQuest)
    throw new QuestFlowSaveError("pageUnavailableSave", "The Quest’s page is not available. Reload before saving.");
  const edited = updateQuestFlowPages([createdPage], nodeId, createdQuest.body);
  const editedPage = edited.pages[0];
  if (!editedPage)
    throw new QuestFlowSaveError("pageUnavailableSave", "The Quest’s page is not available. Reload before saving.");
  input.createComponents.push({
    kind: "flow-page",
    key: `flow-page:${pageId}`,
    label,
    schemaVersion: 1,
    authoringMetadata: { questNodeId: nodeId, generatedName: true },
    body: editedPage,
  });
  includeGeneratedVariables(input, projection, edited.generatedVariables);
  return input;
}

function includeGeneratedVariables(
  input: CompositionSaveUnitInput,
  projection: QuestFlowAuthoringProjection,
  generated: CreateCompositionComponentInput[],
) {
  for (const variable of generated) {
    const existing = projection.variables?.find((entry) => entry.key === variable.key);
    if (!existing) {
      if (!projection.storyResources.some((entry) => entry.key === variable.key)) input.createComponents.push(variable);
    }
  }
}
