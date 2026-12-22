import type { ServerLocalExtension } from "engine/modules/extension/database/entities/server-local-extension.entity.ts";

export const entryIdsOf = (row: ServerLocalExtension | undefined) =>
  row?.manifest?.entries.map((entry) => entry.id) ?? row?.details.entryIds ?? [];
