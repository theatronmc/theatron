import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { type FlowPageBody } from "@apeyron-engineering/shared-types";
import { link, node, pageOf } from "@/features/studio-flow/utils/page-test-support";
import { testMessages } from "@/lib/test-messages";
import { present } from "@/lib/test-support";
import { usePageCanvasEdges } from "./use-page-canvas-edges";

function projected(page: FlowPageBody) {
  let edges: ReturnType<typeof usePageCanvasEdges>["projectedEdges"] = [];
  function Probe() {
    edges = usePageCanvasEdges({ page, onChange: () => true }).projectedEdges;
    return null;
  }
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      <Probe />
    </NextIntlClientProvider>,
  );
  return (id: string) => present(edges.find((edge) => edge.id === id));
}

const incompatiblePage = pageOf(
  [
    node("trigger", "event.npc-right-click"),
    node("reward", "action.quest-reward-item", "Hand out the prize"),
    node("message", "action.message"),
  ],
  [link("trigger", "reward"), link("trigger", "message")],
);

test("an existing connection that cannot work is drawn in the danger colour and says why", () => {
  const edge = projected(incompatiblePage)("trigger-reward");
  expect(edge.ariaLabel).toBe("“Hand out the prize” can’t run after an NPC trigger.");
  expect(edge.style?.stroke).toBe("var(--destructive-text)");
  expect(edge.data?.incompatibility).toBe("“Hand out the prize” can’t run after an NPC trigger.");
});

test("a connection that works keeps its own colour and carries no reason", () => {
  const edge = projected(incompatiblePage)("trigger-message");
  expect(edge.style?.stroke).toBe("var(--primary)");
  expect(edge.data?.incompatibility).toBeUndefined();
});
