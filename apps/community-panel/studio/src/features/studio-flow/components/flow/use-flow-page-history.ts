"use client";

import { useEffect, useRef } from "react";
import type { FlowPageBody } from "@apeyron-engineering/shared-types";

type Graph = Pick<FlowPageBody, "nodes" | "edges">;
const graphOf = ({ nodes, edges }: FlowPageBody): Graph => ({ nodes, edges });
const sameGraph = (left: Graph, right: Graph) => JSON.stringify(left) === JSON.stringify(right);
const HISTORY_LIMIT = 50;

export function useFlowPageHistory(
  page: FlowPageBody,
  savedPage: FlowPageBody | undefined,
  isDirty: boolean,
  onChange: (page: FlowPageBody) => boolean,
) {
  const history = useRef({
    savedPage,
    current: graphOf(page),
    past: [] as Graph[],
    future: [] as Graph[],
    pending: null as { direction: "undo" | "redo"; graph: Graph } | null,
  });

  useEffect(() => {
    const state = history.current;
    const graph = graphOf(page);
    if (!isDirty || savedPage !== state.savedPage) {
      history.current = { savedPage, current: graph, past: [], future: [], pending: null };
      return;
    }
    if (sameGraph(graph, state.current)) return;
    if (state.pending && sameGraph(graph, state.pending.graph)) {
      const undo = state.pending.direction === "undo";
      (undo ? state.past : state.future).pop();
      (undo ? state.future : state.past).push(state.current);
    } else {
      state.past.push(state.current);
      if (state.past.length > HISTORY_LIMIT) state.past.shift();
      state.future = [];
    }
    state.current = graph;
    state.pending = null;
  }, [page, savedPage, isDirty]);

  return (direction: "undo" | "redo") => {
    const state = history.current;
    const graph = (direction === "undo" ? state.past : state.future).at(-1);
    if (!graph) return;
    // Consume history only when the mutation gate accepts the change.
    state.pending = { direction, graph };
    onChange({ ...page, ...structuredClone(graph) });
  };
}
