import type { ExtensionNodeSummary } from "@apeyron-engineering/shared-types/extensions";
import { localContent } from "engine/modules/extension/domain/local-extension-content.ts";
import type { ServerLocalExtension } from "engine/modules/extension/database/entities/server-local-extension.entity.ts";

export const NODE_CATALOG_PAGE_SIZE = 50;

export function mergeLocalEntries(
  page: { entries: ExtensionNodeSummary[]; overflow: ExtensionNodeSummary | null },
  local: ServerLocalExtension[],
  cursor: string | undefined,
) {
  const merged = [
    ...page.entries,
    ...(page.overflow ? [page.overflow] : []),
    ...local
      .flatMap((row) => {
        const { manifest, version } = localContent(row);
        return manifest.entries.map((entry): ExtensionNodeSummary => ({
          entryId: entry.id,
          revision: entry.revision,
          family: entry.family,
          scopes: entry.scopes,
          label: entry.presentation.label,
          description: entry.presentation.description,
          releaseId: null,
          origin: "local",
          extensionTitle: row.extensionId,
          extensionVersion: version,
        }));
      })
      .filter((entry) => !cursor || entry.entryId > cursor),
  ].sort((a, b) => (a.entryId < b.entryId ? -1 : 1));
  const entries = merged.slice(0, NODE_CATALOG_PAGE_SIZE);
  return {
    entries,
    nextCursor: merged.length > NODE_CATALOG_PAGE_SIZE ? (entries[NODE_CATALOG_PAGE_SIZE - 1]?.entryId ?? null) : null,
  };
}
