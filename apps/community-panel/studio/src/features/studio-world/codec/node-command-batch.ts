import {
  CONTENT_KIND,
  pageNodeCommandsBetween,
  type BookPageBody,
  type PageNodeCommandBatchRequest,
} from "@apeyron-engineering/shared-types";
import type { CompositionRows, CompositionSavePlan } from "./composition-codec";

export function mapNodeCommandBatch(
  rows: CompositionRows,
  plan: CompositionSavePlan,
): Omit<PageNodeCommandBatchRequest, "requestId"> | null {
  if (
    plan.createComponents.length ||
    plan.deleteComponents.length ||
    plan.createPlacements.length ||
    plan.updatePlacements.length ||
    plan.deletePlacements.length
  )
    return null;
  const book = rows.components.find((row) => row.kind === CONTENT_KIND.FLOW_BOOK && row.key === "server:flow-book");
  if (!book || !plan.updateComponents.length) return null;
  const pages: PageNodeCommandBatchRequest["pages"] = [];
  for (const operation of plan.updateComponents) {
    const row = rows.components.find((entry) => entry.id === operation.id);
    if (
      !row ||
      row.kind !== CONTENT_KIND.FLOW_PAGE ||
      !operation.input.body ||
      (operation.input.label !== undefined && operation.input.label !== row.label) ||
      operation.input.authoringMetadata !== undefined
    )
      return null;
    const commands = pageNodeCommandsBetween(row.body as BookPageBody, operation.input.body as BookPageBody);
    if (commands.length)
      pages.push({ pageId: String(row.body.pageId), expectedPageRevision: row.lockVersion, commands });
  }
  return pages.length ? { expectedBookRevision: book.lockVersion, pages } : null;
}
