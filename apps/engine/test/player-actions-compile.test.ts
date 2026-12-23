import { describe, expect, test } from "bun:test";
import {
  CONTENT_KIND,
  SCOPED_FLOW_START_NODES,
  ensureScopedFlowStartNodes,
  compileGlobalGameplayFlowBook,
  flowPageNodeSpec,
  npcTrigger,
  type CapturedNpcProgram,
  type FlowBookBody,
  type FlowPageBody,
  type PublishCaptureCandidate,
  type ScopedFlow,
  type ScopedFlowNode,
} from "@apeyron-engineering/shared-types";
import { compileScopedFlowGraphs, validateScopedFlows } from "engine/modules/authoring";

const PLAYER_ACTIONS = [
  "action.player-actionbar",
  "action.player-title",
  "action.particle",
  "action.damage",
  "action.heal",
  "action.knockback",
  "action.velocity",
  "action.visual-lightning",
  "action.projectile",
  "action.player-take-item",
  "action.player-checkpoint",
];

const LOCATED_ACTIONS = ["action.particle", "action.visual-lightning"];

const WRITTEN_TEXT: Record<string, Record<string, unknown>> = {
  "action.player-actionbar": { message: "Welcome" },
  "action.player-title": { title: "Welcome" },
};

const NPC_RIGHT_CLICK = "event.npc-right-click";

function actionNode(type: string): ScopedFlowNode {
  return {
    id: "action",
    nodeType: type,
    config: { ...structuredClone(flowPageNodeSpec(type)?.defaultConfig ?? {}), ...WRITTEN_TEXT[type] },
    x: 0,
    y: 0,
  };
}

type FlowAfter = (start: ScopedFlowNode) => ScopedFlow;

const actionAfter =
  (type: string): FlowAfter =>
  (start) => ({
    schemaVersion: 1,
    nodes: [start, actionNode(type)],
    edges: [{ id: "start-action", source: start.id, sourcePort: "out", target: "action", targetPort: "in" }],
  });

const HAS_KEY = {
  op: "eq",
  left: { kind: "variable", variableKey: "story:has-key" },
  right: { kind: "literal", value: true },
};

function conditionNode(id: string, nodeType: string, config: Record<string, unknown> = {}): ScopedFlowNode {
  return { id, nodeType, config, x: 0, y: 0 };
}

const gatedMessageAfter =
  (conditions: ScopedFlowNode[], conditionEdges: ScopedFlow["edges"], inline?: unknown): FlowAfter =>
  (start) => ({
    schemaVersion: 1,
    nodes: [
      start,
      ...conditions,
      conditionNode("gate", "condition.gate", inline === undefined ? {} : { condition: inline }),
      { ...actionNode("action.message"), config: { message: "Welcome" } },
    ],
    edges: [
      { id: "start-gate", source: start.id, sourcePort: "out", target: "gate", targetPort: "in" },
      { id: "gate-action", source: "gate", sourcePort: "out", target: "action", targetPort: "in" },
      ...conditionEdges,
    ],
  });

const check = conditionNode("check", "condition.comparison", { condition: HAS_KEY });
const intoGate = (source: string, sourcePort = "condition", targetPort = "condition") => ({
  id: `${source}-gate`,
  source,
  sourcePort,
  target: "gate",
  targetPort,
});
const intoGroup = (target: string, targetPort = "conditions", source = "check") => ({
  id: `${source}-${target}`,
  source,
  sourcePort: "condition",
  target,
  targetPort,
});

function candidateOf(
  parts: Pick<PublishCaptureCandidate, "npcPrograms"> & {
    placements?: PublishCaptureCandidate["composition"]["placements"];
  },
): PublishCaptureCandidate {
  return {
    sourceHash: "hash",
    npcPrograms: parts.npcPrograms,
    composition: { components: [HAS_KEY_VARIABLE], placements: parts.placements ?? [], scenarioVersions: [] },
    disabledExecutionUnits: [],
    diagnostics: [],
    publishable: true,
  };
}

const HAS_KEY_VARIABLE = {
  kind: CONTENT_KIND.VARIABLE,
  key: "story:has-key",
  label: "Has key",
  schemaVersion: 1,
  body: { type: "boolean", defaultValue: false, scope: "player" },
} as const;

const CHECKPOINT_POINT = {
  kind: "world-point",
  key: "point:checkpoint",
  label: "Checkpoint",
  schemaVersion: 1,
  body: { kind: "poi" },
  definitionKey: null,
};

function afterNpcRightClick(flowAfter: FlowAfter): PublishCaptureCandidate {
  const trigger = npcTrigger(NPC_RIGHT_CLICK);
  if (!trigger) throw new Error("Missing the NPC right-click trigger");
  const start: ScopedFlowNode = {
    id: trigger.programId,
    nodeType: NPC_RIGHT_CLICK,
    config: { ...trigger.defaultConfig },
    x: 0,
    y: 0,
    start: true,
    deletable: false,
  };
  const program: CapturedNpcProgram = {
    subjectNodeId: "npc-node",
    pageId: "page",
    label: "Guard",
    flow: flowAfter(start),
    nodeIds: {},
    definitionKey: "npc:guard",
  };
  return candidateOf({
    npcPrograms: {
      programs: [program],
      owners: [
        {
          subjectNodeId: "npc-node",
          origin: "placement",
          ownerKey: "placement:guard",
          label: "Guard",
          pageId: "page",
          sourceKey: "placement:guard",
        },
      ],
    },
    placements: [CHECKPOINT_POINT],
  });
}

function afterRegionEnter(flowAfter: FlowAfter): PublishCaptureCandidate {
  const [enter] = SCOPED_FLOW_START_NODES.region;
  if (!enter) throw new Error("Missing the region enter trigger");
  return candidateOf({
    npcPrograms: { programs: [], owners: [] },
    placements: [
      {
        kind: CONTENT_KIND.REGION,
        key: "region:square",
        label: "Square",
        schemaVersion: 1,
        body: { key: "region:square", flow: ensureScopedFlowStartNodes("region", flowAfter(enter)) },
        definitionKey: null,
      },
      CHECKPOINT_POINT,
    ],
  });
}

describe.each([
  ["an NPC right-click", afterNpcRightClick],
  ["a region entry", afterRegionEnter],
])("a scoped Flow from %s", (_name, candidateAfter) => {
  test.each(PLAYER_ACTIONS)("runs %s and compiles to a runtime graph without diagnostics", (type) => {
    const candidate = candidateAfter(actionAfter(type));
    expect(() => validateScopedFlows(candidate)).not.toThrow();
    const [program] = compileScopedFlowGraphs(candidate, new Map(), new Map());
    const action = program?.graph.nodes.find((node) => node.id !== "called")?.id ?? "";
    expect(program?.graph.edges).toContainEqual({
      from: { node: "called", port: "out" },
      to: { node: action, port: "in" },
    });
    expect(program?.graph.edges.some((edge) => edge.from.port === "origin")).toBe(LOCATED_ACTIONS.includes(type));
  });

  test.each([
    ["a Condition", [check], [intoGate("check")], undefined],
    ["a Condition on the main input, with an empty inline one", [check], [intoGate("check", "out", "in")], null],
    ["All", [check, conditionNode("group", "condition.all")], [intoGate("group"), intoGroup("group")], undefined],
    ["Any", [check, conditionNode("group", "condition.any")], [intoGate("group"), intoGroup("group")], undefined],
    [
      "Not around All",
      [check, conditionNode("group", "condition.all"), conditionNode("not", "condition.not")],
      [intoGate("not"), intoGroup("group"), intoGroup("not", "operand", "group")],
      undefined,
    ],
  ])("publishes an If / Else fed by %s", (_case, conditions, edges, inline) => {
    const candidate = candidateAfter(gatedMessageAfter(conditions, edges, inline));
    expect(() => validateScopedFlows(candidate)).not.toThrow();
    const [program] = compileScopedFlowGraphs(
      candidate,
      new Map([[HAS_KEY_VARIABLE.key, HAS_KEY_VARIABLE.body]]),
      new Map(),
    );
    expect(JSON.stringify(program?.graph)).toContain("story:has-key");
  });

  test("names the connection when a Condition is wired to a port the If / Else does not have", () => {
    const flow = gatedMessageAfter([check], [intoGate("check", "condition", "elsewhere")], HAS_KEY);
    let refusal: unknown;
    try {
      validateScopedFlows(candidateAfter(flow));
    } catch (error) {
      refusal = error;
    }
    expect(JSON.stringify(refusal)).toContain("compile.flow.edge-port-incompatible");
  });

  test("refuses an If / Else fed by an empty group", () => {
    const flow = gatedMessageAfter([conditionNode("group", "condition.all")], [intoGate("group")]);
    expect(() => validateScopedFlows(candidateAfter(flow))).toThrow();
  });
});

describe("a global event", () => {
  test("refuses an NPC movement, which has no NPC to move", () => {
    const book: FlowBookBody = {
      schemaVersion: 1,
      chapters: [],
      pages: [{ id: "page", label: "Page", chapterId: null }],
    };
    const movement = flowPageNodeSpec("action.npc-movement");
    const join = flowPageNodeSpec("event.player-join");
    const page: FlowPageBody = {
      schemaVersion: 1,
      pageId: "page",
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [
        { id: "join", nodeType: "event.player-join", x: 0, y: 0, config: structuredClone(join?.defaultConfig ?? {}) },
        {
          id: "move",
          nodeType: "action.npc-movement",
          x: 0,
          y: 0,
          config: structuredClone(movement?.defaultConfig ?? {}),
        },
      ],
      edges: [{ id: "join-move", source: "join", sourcePort: "out", target: "move", targetPort: "in" }],
    };
    const { diagnostics } = compileGlobalGameplayFlowBook(book, [page]);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toContain("flow-book.global-node-unsupported");
  });
});
