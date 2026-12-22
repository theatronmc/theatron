import type { FlowBookBody, FlowPageBody, QuestFlowAuthoringProjection } from "@apeyron-engineering/shared-types";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/save-units/contract";

/** Name provenance belongs to the generated Page, even when its Quest moves elsewhere. */
export function includeGeneratedQuestPageNames(
  input: CompositionSaveUnitInput,
  projection: QuestFlowAuthoringProjection,
  nextPages: readonly FlowPageBody[],
): void {
  if (!projection.book) return;
  for (const quest of projection.quests) {
    const next = nextPages
      .flatMap((page) => page.nodes)
      .find((node) => node.id === quest.nodeId && node.nodeType === "quest");
    if (!next || next.config.title === quest.body.title) continue;
    const origin = projection.pages.find(
      (page) => page.authoringMetadata?.generatedName === true && page.authoringMetadata.questNodeId === quest.nodeId,
    );
    if (!origin || !projection.book.body.pages.some((page) => page.id === origin.body.pageId)) continue;
    const label = String(next.config.title ?? "").trim() || "New quest";
    const pageUpdate = input.updateComponents.find((entry) => entry.id === origin.id);
    if (pageUpdate) pageUpdate.input.label = label;
    else input.updateComponents.push({ id: origin.id, input: { expectedLockVersion: origin.lockVersion, label } });
    let bookUpdate = input.updateComponents.find((entry) => entry.id === projection.book!.id);
    if (!bookUpdate) {
      bookUpdate = {
        id: projection.book.id,
        input: { expectedLockVersion: projection.book.lockVersion, body: structuredClone(projection.book.body) },
      };
      input.updateComponents.push(bookUpdate);
    }
    const book = bookUpdate.input.body as unknown as FlowBookBody;
    bookUpdate.input.body = {
      ...book,
      pages: book.pages.map((page) => (page.id === origin.body.pageId ? { ...page, label } : page)),
    };
  }
}
