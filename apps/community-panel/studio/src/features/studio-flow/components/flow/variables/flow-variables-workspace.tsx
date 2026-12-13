"use client";

import type {
  CompositionComponentDetail,
  FlowBookComponentDetail,
  FlowVariableDetail,
  FlowVariablesCatalogProjection,
  UpdateCompositionComponentInput,
} from "@apeyron-engineering/shared-types";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import { UnsupportedHistoryGuardNotice } from "@/components/layouts/server-action-bar";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import { FlowVariablesView } from "./flow-variables-view";
import { useFlowVariablesState } from "./use-flow-variables-state";
import type { VariableStateResetOutcome, VariableStateResetTarget } from "./variable-state-reset";

export interface FlowVariablesWorkspaceProps {
  serverId: string;
  book?: FlowBookComponentDetail | null;
  projection: FlowVariablesCatalogProjection;
  search: string;
  onSearch: (value: string) => void;
  onNext: () => void;
  catalogLoading?: boolean;
  onSave: (
    variable: CompositionComponentDetail,
    input: UpdateCompositionComponentInput,
  ) => Promise<CompositionComponentDetail | void>;
  onDelete: (variable: CompositionComponentDetail) => Promise<void>;
  onCreate: (
    variable: PendingStoryResource,
  ) => Promise<CompositionComponentDetail | void>;
  selectedVariableId?: string | null;
  detail?: FlowVariableDetail | null;
  detailLoading?: boolean;
  detailError?: Error | null;
  typeFilter?: string;
  onTypeFilterChange?: (value: string) => void;
  onSelectVariable?: (id: string) => void;
  onCloseInspector?: () => void;
  onReloadDetail?: () => void;
  onOpenPage?: (pageId: string) => void;
  /** Omit when resetting is forbidden. An `unavailableReason` disables the controls. */
  stateReset?: {
    unavailableReason: string | null;
    onReset: (
      target: VariableStateResetTarget,
    ) => Promise<VariableStateResetOutcome>;
  };
}

export function FlowVariablesWorkspace(props: FlowVariablesWorkspaceProps) {
  const state = useFlowVariablesState(props);
  if (!state.historyGuardSupported) return <UnsupportedHistoryGuardNotice />;

  return (
    <SectionErrorBoundary name={state.t("editorName")}>
      <FlowVariablesView props={props} state={state} />
    </SectionErrorBoundary>
  );
}
