import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import {
  EXTENSION_ENTRY_NODE_TYPE,
  FLOW_PAGE_NODE_SPECS,
  NPC_PAGE_NODE_SPECS,
  extensionEntryNodeConfig,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { testMessages } from "@/lib/test-messages";
import { present } from "@/lib/test-support";
import { PageNode } from "./page-node";
import type { PageCanvasNode } from "./canvas-model";
import { PageCanvasContext } from "./page-canvas-context";
import { handleKey, type ConnectionInProgress } from "./page-connection";

const HANDLES: Readonly<Record<string, string>> = {
  "objective.generic": "completed>condition requirements<condition visibleWhen<condition",
  "objective.condition": "completed>condition completedWhen<condition visibleWhen<condition",
  "objective.kill-entity": "completed>condition visibleWhen<condition",
  "objective.interact-npc": "completed>condition visibleWhen<condition",
  "objective.reach-location": "completed>condition visibleWhen<condition",
  "action.quest-reward-item": "in<execution out>execution",
  "action.quest-reward-experience": "in<execution out>execution",
  "event.quest-completed": "out>execution",
  "condition.objective-completed": "condition>condition",
  quest: "activeWhen<condition completed>execution completedWhen<condition",
  "condition.comparison": "condition>condition",
  "condition.all": "condition>condition conditions<condition",
  "condition.any": "condition>condition conditions<condition",
  "condition.not": "condition>condition operand<condition",
  "event.player-join": "out>execution",
  "event.player-respawn": "out>execution",
  "event.block-break": "out>execution",
  "event.block-place": "out>execution",
  "event.block-interaction": "out>execution",
  "event.entity-kill": "out>execution",
  "event.item-pickup": "out>execution",
  "event.npc-interaction": "out>execution",
  "event.region-enter": "out>execution",
  "event.region-exit": "out>execution",
  "event.variable-changed": "out>execution",
  "event.player-quit": "out>execution",
  "event.player-death": "out>execution",
  "event.player-world-change": "out>execution",
  "event.player-teleport": "out>execution",
  "event.player-kill-player": "out>execution",
  "event.player-gamemode-change": "out>execution",
  "event.player-held-slot-change": "out>execution",
  "event.item-consume": "out>execution",
  "event.item-drop": "out>execution",
  "event.item-craft": "out>execution",
  "event.item-equip": "out>execution",
  "event.item-unequip": "out>execution",
  "event.player-hit-entity": "out>execution",
  "event.player-damaged": "out>execution",
  "event.projectile-hit-block": "out>execution",
  "event.projectile-hit-entity": "out>execution",
  "event.quest-started": "out>execution",
  "event.quest-status-changed": "out>execution",
  "event.objective-progressed": "out>execution",
  "event.objective-completed": "out>execution",
  "event.npc-attacked": "out>execution",
  "event.npc-died": "out>execution",
  "condition.gate": "else>execution in<gate out>execution",
  "action.message": "in<execution out>execution",
  "action.player-give-item": "in<execution out>execution",
  "action.player-give-experience": "in<execution out>execution",
  "action.player-teleport": "in<execution out>execution",
  "action.player-effect": "in<execution out>execution",
  "action.player-sound": "in<execution out>execution",
  "action.command": "error>execution in<execution out>execution",
  "action.player-actionbar": "in<execution out>execution",
  "action.player-title": "in<execution out>execution",
  "action.particle": "in<execution out>execution",
  "action.damage": "in<execution out>execution",
  "action.heal": "in<execution out>execution",
  "action.knockback": "in<execution out>execution",
  "action.velocity": "in<execution out>execution",
  "action.visual-lightning": "in<execution out>execution",
  "action.projectile": "in<execution out>execution",
  "action.player-take-item": "in<execution out>execution",
  "action.player-checkpoint": "in<execution out>execution",
  "action.conversation": "in<execution out>execution",
  "action.npc-presence": "in<execution out>execution",
  "action.npc-movement": "in<execution out>execution",
  "action.npc-animation": "in<execution out>execution",
  "action.npc-gesture": "in<execution out>execution",
  "action.npc-combat": "in<execution out>execution",
  "action.variable-set": "in<execution out>execution",
  crowd: "npc>data",
  population: "subject<data",
  dialogue: "",
  "event.npc-right-click": "npc<data out>execution",
  "event.npc-left-click": "npc<data out>execution",
  "event.npc-damaged": "npc<data out>execution",
  "event.npc-proximity": "npc<data out>execution",
};

const extensionConfig = {
  label: "Grant kit",
  extensionId: "example:kit",
  entryId: "example:kit.grant",
  revision: 1,
  entrySha256: "a".repeat(64),
  origin: "local",
  scopes: ["player"],
  configuration: {},
  ports: [
    { id: "run", direction: "input", channel: "execution", label: "Run" },
    { id: "amount", direction: "input", channel: "value", type: { kind: "integer" }, label: "Amount" },
    { id: "done", direction: "output", channel: "execution", label: "Done" },
    { id: "granted", direction: "output", channel: "condition", type: { kind: "boolean" }, label: "Granted" },
  ],
};

function node(nodeType: string, config: Record<string, unknown> = {}): FlowPageNode {
  return { id: "n", nodeType, config, x: 0, y: 0 };
}

function render(
  entry: FlowPageNode,
  data: Partial<PageCanvasNode["data"]> = {},
  selected = false,
  connectionInProgress: ConnectionInProgress | null = null,
) {
  const props = { id: entry.id, selected, data: { node: entry, ...data } } as unknown as NodeProps<PageCanvasNode>;
  const markup = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      <ReactFlowProvider>
        <PageCanvasContext.Provider value={{ standingNpcIds: new Set(), connectionInProgress }}>
          <PageNode {...props} />
        </PageCanvasContext.Provider>
      </ReactFlowProvider>
    </NextIntlClientProvider>,
  );
  return parseHTML(`<html><body>${markup}</body></html>`).document.body;
}

function handles(body: ReturnType<typeof render>): string {
  return [...body.querySelectorAll("[data-handleid]")]
    .map((handle) => {
      const direction = handle.classList.contains("source") ? ">" : "<";
      const kind = /(execution|condition|data) (?:input|output)$/.exec(handle.getAttribute("aria-label") ?? "")?.[1];
      return `${handle.getAttribute("data-handleid")}${direction}${kind ?? "gate"}`;
    })
    .sort((left, right) => left.localeCompare(right))
    .join(" ");
}

test("every node type keeps its handle ids, sides and port kinds", () => {
  const types = [...new Set([...FLOW_PAGE_NODE_SPECS, ...NPC_PAGE_NODE_SPECS].map((spec) => spec.type))].filter(
    (type) => type !== "npc" && type !== "placement",
  );
  expect(Object.fromEntries(types.map((type) => [type, handles(render(node(type)))]))).toEqual(HANDLES);
});

test("an extension node keeps one handle for each declared port, data ports included", () => {
  expect(extensionEntryNodeConfig(extensionConfig)).toBeDefined();
  expect(handles(render(node(EXTENSION_ENTRY_NODE_TYPE, extensionConfig)))).toBe(
    "amount<data done>execution granted>condition run<execution",
  );
});

const slot = (body: ReturnType<typeof render>) => present(body.querySelector('[data-slot="flow-node"]'));

test("a node shows its icon tile, kind, name, summary and ports", () => {
  const body = render(node("action.message", { label: "Greet the player", message: "Welcome" }));
  expect(slot(body).getAttribute("data-state")).toBe("default");
  expect(body.querySelector("svg.size-4")).not.toBeNull();
  for (const text of ["Action", "Greet the player", "Welcome"]) expect(slot(body).textContent).toContain(text);
  expect(body.querySelectorAll("[data-handleid]")).toHaveLength(2);
});

test("a long name is cut on one line and the full name stays reachable", () => {
  const label = "A very long node name ".repeat(8);
  const name = present(render(node("action.message", { label })).querySelector("p[title]"));
  expect(name.getAttribute("class")).toContain("truncate");
  expect(name.getAttribute("title")).toBe(label);
});

test("an incomplete node says so in words and with an icon", () => {
  const body = render(node("action.message", { message: "" }));
  expect(slot(body).getAttribute("data-state")).toBe("incomplete");
  expect(slot(body).textContent).toContain("Needs setup");
  expect(body.querySelector("svg.lucide-triangle-alert")).not.toBeNull();
});

test("an unavailable node says so, with an icon and a dashed outline", () => {
  const marked = render(node(EXTENSION_ENTRY_NODE_TYPE, extensionConfig), { unavailable: true, incomplete: true });
  const broken = render(node(EXTENSION_ENTRY_NODE_TYPE, { label: "Broken" }));
  for (const body of [marked, broken]) {
    expect(slot(body).getAttribute("data-state")).toBe("unavailable");
    expect(slot(body).getAttribute("class")).toContain("outline-dashed");
    expect(slot(body).textContent).toContain("Pinned definition unavailable");
    expect(slot(body).textContent).not.toContain("Needs setup");
  }
});

test("a selected node gets a ring, not only another colour", () => {
  const entry = node("action.message", { message: "Welcome" });
  expect(slot(render(entry, {}, true)).getAttribute("class")).toContain("ring-2");
  expect(slot(render(entry)).getAttribute("class")).not.toContain("ring-2");
});

test("a quest objective names its place in the sequence where other nodes name their kind", () => {
  const body = render(node("objective.generic", { label: "Collect" }), { sequenceLabel: "Step 2" });
  expect(body.querySelector(".type-overline")?.textContent).toBe("Step 2");
});

const compatibilities = (body: ReturnType<typeof render>) =>
  Object.fromEntries(
    [...body.querySelectorAll(".flow-handle")].map((handle) => [
      handle.getAttribute("data-handleid"),
      handle.getAttribute("data-compatible-handle"),
    ]),
  );
const refused = (body: ReturnType<typeof render>) => body.querySelector("[data-connection-refused]") !== null;

test("while a connection is made, ports show whether they can take it and a node with none looks switched off", () => {
  const entry = node("action.message", { message: "Welcome" });
  const from = (nodeId: string, ...handles: string[]): ConnectionInProgress => ({
    start: { nodeId, handleId: "out", handleType: "source" },
    handles: new Set(handles),
  });
  const idle = render(entry);
  expect(compatibilities(idle)).toEqual({ in: null, out: null });
  expect(refused(idle)).toBe(false);

  const accepting = render(entry, {}, false, from("other", handleKey("n", "target", "in")));
  expect(compatibilities(accepting)).toEqual({ in: "true", out: "false" });
  expect(refused(accepting)).toBe(false);

  const refusing = render(entry, {}, false, from("other"));
  expect(compatibilities(refusing)).toEqual({ in: "false", out: "false" });
  expect(refused(refusing)).toBe(true);

  const starting = render(entry, {}, false, from("n"));
  expect(compatibilities(starting)).toEqual({ in: "false", out: null });
  expect(refused(starting)).toBe(false);
});
