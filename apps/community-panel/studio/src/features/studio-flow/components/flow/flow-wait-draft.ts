export interface FlowWaitDraft {
  open: boolean;
  draftSeconds: string;
}

export function openFlowWaitDraft(waitSeconds: number): FlowWaitDraft {
  return { open: true, draftSeconds: String(waitSeconds) };
}

export function changeFlowWaitDraft(
  state: FlowWaitDraft,
  draftSeconds: string,
): FlowWaitDraft {
  return { ...state, draftSeconds };
}

export function adjustFlowWaitDraft(
  state: FlowWaitDraft,
  delta: number,
): FlowWaitDraft {
  const current = Number(state.draftSeconds) || 0;
  const next = boundedWaitSeconds(current + delta);
  return { ...state, draftSeconds: String(next) };
}

export function closeFlowWaitDraft(
  state: FlowWaitDraft,
  persistedSeconds: number,
): { state: FlowWaitDraft; commit: number | null } {
  const next = boundedWaitSeconds(Number(state.draftSeconds) || 0);
  return {
    state: { open: false, draftSeconds: String(next) },
    commit: next === persistedSeconds ? null : next,
  };
}

function boundedWaitSeconds(value: number): number {
  return Math.max(0, Math.min(FLOW_EDGE_WAIT_MAX_SECONDS, Math.round(value)));
}
import { FLOW_EDGE_WAIT_MAX_SECONDS } from "@apeyron-engineering/shared-types";
