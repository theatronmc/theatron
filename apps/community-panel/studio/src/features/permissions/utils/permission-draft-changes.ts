import type { PermissionDraft } from "@apeyron-engineering/shared-types";

function changedById<T extends { id: string }>(saved: readonly T[], draft: readonly T[]): number {
  const before = new Map(saved.map((entry) => [entry.id, JSON.stringify(entry)]));
  const after = new Map(draft.map((entry) => [entry.id, JSON.stringify(entry)]));
  let changes = 0;
  for (const [id, json] of after) if (before.get(id) !== json) changes += 1;
  for (const id of before.keys()) if (!after.has(id)) changes += 1;
  return changes;
}

/** Count each changed role or track once, plus any change to the default role. */
export function countPermissionDraftChanges(saved: PermissionDraft, draft: PermissionDraft): number {
  return (
    changedById(saved.roles, draft.roles) +
    changedById(saved.tracks, draft.tracks) +
    (saved.defaultRoleId === draft.defaultRoleId ? 0 : 1)
  );
}
