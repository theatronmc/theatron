import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Viewport } from "@xyflow/react";
import type { FlowPageBody } from "@apeyron-engineering/shared-types";
import { usePageCanvasFlowEvents } from "./use-page-canvas-flow-events";
import { usePageCanvasInspector } from "./use-page-canvas-inspector";

const page: FlowPageBody = {
  schemaVersion: 1,
  pageId: "page",
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [
    { id: "a", nodeType: "event.player-join", x: 3000, y: 10, config: {} },
    { id: "b", nodeType: "event.player-join", x: 0, y: 10, config: {} },
  ],
  edges: [],
};

function mount() {
  const log = { selected: "", focused: 0, viewport: { x: 5, y: 6, zoom: 2 } };
  const canvas = { clientWidth: 1000, clientHeight: 600, focus: () => (log.focused += 1) };
  const state = {
    canvasRef: { current: canvas },
    authoredViewportGesture: { current: true },
    viewport: log.viewport,
    setViewport: (next: Viewport | ((current: Viewport) => Viewport)) => {
      log.viewport = typeof next === "function" ? next(log.viewport) : next;
    },
    setSelectedId: (id: string) => {
      log.selected = id;
    },
  };
  let inspector: ReturnType<typeof usePageCanvasInspector> | undefined;
  let events: ReturnType<typeof usePageCanvasFlowEvents> | undefined;
  function Probe() {
    inspector = usePageCanvasInspector({ state: state as never, clearSelection: () => state.setSelectedId("") });
    events = usePageCanvasFlowEvents({ page, onChange: () => true, state: state as never });
    return null;
  }
  renderToStaticMarkup(<Probe />);
  const select = (...ids: string[]) =>
    events?.onSelectionChange({ nodes: ids.map((id) => ({ id })), edges: [] } as never);
  return { log, select, close: () => inspector?.closeInspector() };
}

test("the inspector follows exactly one selected node and leaves the viewport alone", () => {
  const { log, select } = mount();
  select("a");
  expect(log.selected).toBe("a");
  select("a", "b");
  expect(log.selected).toBe("");
  select("b");
  expect(log.selected).toBe("b");
  select();
  expect(log.selected).toBe("");
  expect(log.viewport).toEqual({ x: 5, y: 6, zoom: 2 });
});

test("closing the inspector clears the selection and gives focus back to the canvas", () => {
  const { log, select, close } = mount();
  select("a");
  close();
  expect(log.selected).toBe("");
  expect(log.focused).toBe(1);
  expect(log.viewport).toEqual({ x: 5, y: 6, zoom: 2 });
});
