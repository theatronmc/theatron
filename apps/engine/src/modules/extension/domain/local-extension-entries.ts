import type { ServerLocalExtension } from "engine/modules/extension/database/entities/server-local-extension.entity.ts";

/** The entries a stored row last named, from its manifest or, once that is gone, from its details. */
export const entryIdsOf = (row: ServerLocalExtension | undefined) =>
  row?.manifest?.entries.map((entry) => entry.id) ?? row?.details.entryIds ?? [];
