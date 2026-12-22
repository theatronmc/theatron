import type { ExtensionNodeSummary } from "@apeyron-engineering/shared-types/extensions";
import type { ServerLocalExtension } from "engine/modules/extension/database/entities/server-local-extension.entity.ts";

export const NODE_CATALOG_PAGE_SIZE = 50;

/**
 * Merges the entries of active local extensions into a page of release entries, in the entry-id order the cursor
 * follows. `overflow` is the first release entry after the page.
 */
export function mergeLocalEntries(
  page: { entries: ExtensionNodeSummary[]; overflow: ExtensionNodeSummary | null },
  local: ServerLocalExtension[],
  cursor: string | undefined,
) {
  const merged = [
    ...page.entries,
    ...(page.overflow ? [page.overflow] : []),
    ...local
      .flatMap((row) =>
        row.manifest!.entries.map((entry): ExtensionNodeSummary => ({
          entryId: entry.id,
          revision: entry.revision,
          family: entry.family,
          scopes: entry.scopes,
          label: entry.presentation.label,
          description: entry.presentation.description,
          releaseId: null,
          origin: "local",
          extensionTitle: row.extensionId,
          extensionVersion: row.version!,
        })),
      )
      .filter((entry) => !cursor || entry.entryId > cursor),
  ].sort((a, b) => (a.entryId < b.entryId ? -1 : 1));
  const entries = merged.slice(0, NODE_CATALOG_PAGE_SIZE);
  return {
    entries,
    nextCursor: merged.length > NODE_CATALOG_PAGE_SIZE ? (entries[NODE_CATALOG_PAGE_SIZE - 1]?.entryId ?? null) : null,
  };
}
