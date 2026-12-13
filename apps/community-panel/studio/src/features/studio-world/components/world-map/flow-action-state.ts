import type { ZoneKind } from "@/features/authoring-kernel/public";

type ZoneFlowAction =
  | { state: "save-required" }
  | { state: "open" }
  | { state: "hidden" };

type FlowPersistenceStatus = { persisted: boolean; dirty: boolean };

export function mustSaveBeforeFlow(status: FlowPersistenceStatus): boolean {
  return !status.persisted || status.dirty;
}

export function flowActionForZone(
  kind: ZoneKind,
  status: FlowPersistenceStatus,
): ZoneFlowAction {
  if (!status.persisted || (kind === "region" && mustSaveBeforeFlow(status))) {
    return { state: "save-required" };
  }

  return kind === "region" ? { state: "open" } : { state: "hidden" };
}
