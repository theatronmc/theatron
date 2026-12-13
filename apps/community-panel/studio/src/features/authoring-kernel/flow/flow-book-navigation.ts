import type { FlowBookBody } from "@apeyron-engineering/shared-types";

export function flowBookNodeHref(
  pathname: string,
  pageId: string,
  chapterId: string | null,
  nodeId?: string,
): string {
  const params = new URLSearchParams({
    chapterId: chapterId ?? "ungrouped",
    pageId,
  });
  if (nodeId) params.set("nodeId", nodeId);
  return `${pathname}?${params.toString()}`;
}

export function flowBookHref(
  pathname: string,
  book: FlowBookBody,
  pageId: string,
  nodeId?: string,
): string {
  const page = book.pages.find((entry) => entry.id === pageId);
  return page
    ? flowBookNodeHref(pathname, pageId, page.chapterId, nodeId)
    : pathname;
}
