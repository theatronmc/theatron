import type { SaveStatusState } from "@/components/ui/save-status";
import type { FlowBookState } from "@/features/studio-flow/components/flow/book/flow-book-workspace-props";

export type FlowBookHeaderInput = Pick<
  FlowBookState,
  "dirty" | "dirtyUnit" | "saving" | "lifecycle" | "moveConflictPageId"
>;

export interface FlowBookHeaderActions {
  status: SaveStatusState;
  conflict: boolean;
  retry: boolean;
  save: { unit: "page" | "structure"; disabled: boolean } | null;
  reload: { latest: boolean; confirm: boolean } | null;
}

export function flowBookHeaderActions({
  dirty,
  dirtyUnit,
  saving,
  lifecycle,
  moveConflictPageId,
}: FlowBookHeaderInput): FlowBookHeaderActions {
  const unit = dirtyUnit === "book" ? "structure" : "page";
  if (saving) {
    return { status: "saving", conflict: false, retry: false, save: { unit, disabled: true }, reload: null };
  }
  if (lifecycle === "conflicted" || moveConflictPageId !== null) {
    return {
      status: "error",
      conflict: true,
      retry: false,
      save: { unit, disabled: lifecycle === "conflicted" || !dirty },
      reload: { latest: true, confirm: dirty },
    };
  }
  if (!dirty) {
    return { status: "saved", conflict: false, retry: false, save: null, reload: { latest: false, confirm: false } };
  }
  const failed = lifecycle === "save-error";
  return {
    status: failed ? "error" : "unsaved",
    conflict: false,
    retry: failed,
    save: { unit, disabled: false },
    reload: null,
  };
}
