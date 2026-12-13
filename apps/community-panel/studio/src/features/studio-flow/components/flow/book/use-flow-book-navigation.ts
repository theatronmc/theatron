import { useState } from "react";
import { expandSmartObjectiveFlow, type FlowPageBody } from "@apeyron-engineering/shared-types";
import type { FlowBookT } from "./flow-book-save-error";
import type { FlowBookWorkspaceProps, FlowBookState } from "@/features/studio-flow/components/flow/book/flow-book-workspace-props";

export function useFlowBookNavigation({
  session, onSelectPage, selectedPageId, state, gameplayPage, setMutationError, t,
}: Pick<FlowBookWorkspaceProps, "session" | "onSelectPage"> & {
  selectedPageId: string | null;
  state: FlowBookState;
  gameplayPage?: FlowPageBody;
  setMutationError: (message: string | null) => void;
  t: FlowBookT;
}) {
  const [pendingPageId, setPendingPageId] = useState<string | null>(null);
  const [pendingNodeId, setPendingNodeId] = useState<string | undefined>();
  const [focusRequest, setFocusRequest] = useState(0);

  const requestPage = (pageId: string, nodeId?: string) => {
    if (pageId === selectedPageId && !nodeId) return;
    setPendingNodeId(nodeId);
    if (state.dirty) setPendingPageId(pageId);
    else navigate(pageId, nodeId);
  };
  const navigate = async (pageId: string, nodeId?: string) => {
    await onSelectPage?.(pageId, nodeId ? { nodeId } : undefined);
    if (nodeId && session.getState().page?.pageId === pageId)
      setFocusRequest((request) => request + 1);
  };
  const expandObjective = (nodeId: string) => {
    if (!gameplayPage) return;
    try {
      const knownPages =
        state.snapshot?.questProjection?.pages.map((entry) => entry.body) ?? [];
      const sourcePages = knownPages.some(
        (entry) => entry.pageId === gameplayPage.pageId,
      )
        ? knownPages.map((entry) =>
            entry.pageId === gameplayPage.pageId ? gameplayPage : entry,
          )
        : [...knownPages, gameplayPage];
      const expanded = expandSmartObjectiveFlow(sourcePages, nodeId);
      const page = expanded.pages.find(
        (entry) => entry.pageId === gameplayPage.pageId,
      );
      if (page) {
        setMutationError(null);
        session.updatePage(page);
      }
    } catch (error) {
      setMutationError(
        error instanceof Error
          ? error.message
          : t("expansionFailed"),
      );
    }
  };

  return { requestPage, navigate, expandObjective, pendingPageId, setPendingPageId, pendingNodeId, focusRequest };
}
