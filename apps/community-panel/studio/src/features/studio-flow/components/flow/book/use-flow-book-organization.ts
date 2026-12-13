import { useRef, useState } from "react";
import { type FlowPageBody } from "@apeyron-engineering/shared-types";
import type { FlowBookWorkspaceProps, FlowBookState } from "@/features/studio-flow/components/flow/book/flow-book-workspace-props";
import { flowBookSaveError, type FlowBookT } from "./flow-book-save-error";

export function useFlowBookOrganization({
  session, onSelectPage, onSave, selectedPageId, state, blocksRemoval, setMutationError, t,
}: Pick<FlowBookWorkspaceProps, "session" | "onSelectPage" | "onSave"> & {
  selectedPageId: string | null;
  state: FlowBookState;
  blocksRemoval: (removedIds: Set<string>, candidate: FlowPageBody | null) => boolean;
  setMutationError: (message: string | null) => void;
  t: FlowBookT;
}) {
  const [organizationTransition, setOrganizationTransition] = useState(false);
  const organizationQueue = useRef<Promise<void>>(Promise.resolve());
  const [pageDelete, setPageDelete] = useState<{
    pageId: string;
    nodeCount: number;
  } | null>(null);

  const saveCurrentUnit = async () => {
    await (onSave ?? session.save)();
  };
  const queueOrganization = <T,>(task: () => Promise<T>) => {
    const next = organizationQueue.current.then(task, task);
    organizationQueue.current = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  const ensureOrganizationReady = async () => {
    const current = session.getState();
    if (
      current.saving ||
      current.lifecycle === "conflicted"
    )
      return false;
    if (current.dirty) await saveCurrentUnit();
    const ready = session.getState();
    return (
      !ready.dirty &&
      !ready.saving &&
      ready.lifecycle !== "conflicted"
    );
  };
  const prepareOrganizationEdit = async () => {
    return queueOrganization(async () => {
      setOrganizationTransition(true);
      setMutationError(null);
      try {
        return await ensureOrganizationReady();
      } catch (error) {
        setMutationError(flowBookSaveError(error, t));
        return false;
      } finally {
        setOrganizationTransition(false);
      }
    });
  };
  const commitOrganizationEdit = async () => {
    await queueOrganization(async () => {
      setOrganizationTransition(true);
      setMutationError(null);
      try {
        if (session.getState().dirtyUnit === "book") await saveCurrentUnit();
      } catch (error) {
        setMutationError(flowBookSaveError(error, t));
      } finally {
        setOrganizationTransition(false);
      }
    });
  };
  const runOrganizationMutation = async (
    mutation: () => void | Promise<void>,
  ) => {
    await queueOrganization(async () => {
      setOrganizationTransition(true);
      setMutationError(null);
      try {
        if (!(await ensureOrganizationReady())) return;
        await mutation();
        if (session.getState().dirtyUnit === "book") await saveCurrentUnit();
      } catch (error) {
        setMutationError(flowBookSaveError(error, t));
      } finally {
        setOrganizationTransition(false);
      }
    });
  };
  const createPage = async (chapterId: string | null) => {
    await runOrganizationMutation(async () => {
      const pageId = session.getState().book
        ? session.createPage(chapterId, t("defaults.newPage"))
        : session.createFirstPage(t("defaults.firstPage"));
      if (pageId) await onSelectPage?.(pageId, { staged: true });
    });
  };
  const deleteCurrentPage = () => {
    if (!selectedPageId) return;
    if (blocksRemoval(new Set(state.page?.nodes.map((node) => node.id)), null))
      return;
    void runOrganizationMutation(() => {
      const result = session.deletePage(selectedPageId);
      if (result?.impact)
        setPageDelete({
          pageId: selectedPageId,
          nodeCount: result.impact.nodeCount,
        });
    });
  };

  return {
    organizationTransition, createPage, deleteCurrentPage, runOrganizationMutation,
    prepareOrganizationEdit, commitOrganizationEdit, pageDelete, setPageDelete,
  };
}
