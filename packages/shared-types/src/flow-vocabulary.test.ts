import { describe, expect, test } from "bun:test";
import type { AuthoringResourceDiagnostic, FlowBookBody } from "./authoring";
import { NODE_FAMILIES } from "./composition/families";
import { flowVocabularySpecs } from "./composition/npc-page";
import {
  BUILTIN_FLOW_NODES,
  FLOW_PAGE_NODE_SPECS,
  SCOPED_FLOW_START_NODES,
  flowPageNodeSpec,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageNode,
  type FlowVocabulary,
} from "./flow";
import { compileGlobalGameplayFlowBook } from "./flow-book-graph";
import { EXTENSION_ENTRY_NODE_TYPE } from "./flow-extension-node";
import { globalGameplayEventNodeSpec } from "./global-gameplay-events";
import { compileQuestCompletionPlans } from "./quest-completion-plan";
import { flowConditionForPort } from "./quest-flow-conditions";
import { FLOW_VOCABULARIES, vocabularyRuns, type VocabularyRoot } from "./flow-vocabulary";

const CATALOGUE: readonly string[] = [
  ...new Set([
    ...FLOW_PAGE_NODE_SPECS.map((spec) => spec.type),
    ...Object.keys(NODE_FAMILIES),
    ...BUILTIN_FLOW_NODES.map((spec) => spec.type),
    ...Object.values(SCOPED_FLOW_START_NODES).flatMap((nodes) => nodes.map((node) => node.nodeType)),
    EXTENSION_ENTRY_NODE_TYPE,
  ]),
].sort((a, b) => a.localeCompare(b));

const PAGE_ACTIONS = [
  "action.command",
  "action.message",
  "action.player-effect",
  "action.player-give-experience",
  "action.player-give-item",
  "action.player-sound",
  "action.player-teleport",
  "action.variable-set",
];
const PAGE_CONDITIONS = ["condition.comparison", "condition.gate"];
const NPC_ACTIONS = [
  "action.conversation",
  "action.npc-animation",
  "action.npc-combat",
  "action.npc-gesture",
  "action.npc-movement",
  "action.npc-presence",
];

const PLAYER_GAMEPLAY_ACTIONS = [
  "action.damage",
  "action.heal",
  "action.knockback",
  "action.particle",
  "action.player-actionbar",
  "action.player-checkpoint",
  "action.player-take-item",
  "action.player-title",
  "action.projectile",
  "action.velocity",
  "action.visual-lightning",
];

const GLOBAL_EVENTS = [
  "event.block-break",
  "event.block-interaction",
  "event.block-place",
  "event.entity-kill",
  "event.item-consume",
  "event.item-craft",
  "event.item-drop",
  "event.item-equip",
  "event.item-pickup",
  "event.item-unequip",
  "event.npc-attacked",
  "event.npc-died",
  "event.npc-interaction",
  "event.objective-completed",
  "event.objective-progressed",
  "event.player-damaged",
  "event.player-death",
  "event.player-gamemode-change",
  "event.player-held-slot-change",
  "event.player-hit-entity",
  "event.player-join",
  "event.player-kill-player",
  "event.player-quit",
  "event.player-respawn",
  "event.player-teleport",
  "event.player-world-change",
  "event.projectile-hit-block",
  "event.projectile-hit-entity",
  "event.quest-started",
  "event.quest-status-changed",
  "event.region-enter",
  "event.region-exit",
  "event.variable-changed",
];

const GLOBAL_ACTIONS = [
  "action.command",
  "action.damage",
  "action.heal",
  "action.knockback",
  "action.message",
  "action.particle",
  "action.player-actionbar",
  "action.player-checkpoint",
  "action.player-effect",
  "action.player-give-experience",
  "action.player-give-item",
  "action.player-sound",
  "action.player-take-item",
  "action.player-teleport",
  "action.player-title",
  "action.projectile",
  "action.variable-set",
  "action.velocity",
  "action.visual-lightning",
];

const COMPLETION_ACTIONS = [
  "action.command",
  "action.message",
  "action.player-effect",
  "action.player-give-experience",
  "action.player-give-item",
  "action.player-sound",
  "action.player-teleport",
  "action.quest-reward-experience",
  "action.quest-reward-item",
  "action.variable-set",
];

const COMPLETION_VALUE_CONDITIONS = ["condition.all", "condition.any", "condition.comparison", "condition.not"];

const SCOPED_NODES = [...PAGE_ACTIONS, ...PLAYER_GAMEPLAY_ACTIONS, ...PAGE_CONDITIONS];

const EXPECTED = {
  "npc-trigger": {
    roots: ["event.npc-damaged", "event.npc-left-click", "event.npc-proximity", "event.npc-right-click"],
    nodes: [...SCOPED_NODES, ...NPC_ACTIONS],
  },
  "region-trigger": {
    roots: ["event.region-enter", "event.region-exit", "event.region-inside"],
    nodes: SCOPED_NODES,
  },
  "point-trigger": {
    roots: ["event.point-proximity"],
    nodes: SCOPED_NODES,
  },
  "spawn-trigger": {
    roots: ["event.spawn-first-entry", "event.spawn-respawn"],
    nodes: SCOPED_NODES,
  },
  "global-event": {
    roots: [...GLOBAL_EVENTS, "extension.entry"],
    nodes: [...GLOBAL_ACTIONS, "condition.gate", "extension.entry"],
  },
  "quest-completion": {
    roots: ["event.quest-completed", "quest"],
    nodes: [...COMPLETION_ACTIONS, ...COMPLETION_VALUE_CONDITIONS, "condition.gate"],
  },
  "quest-condition": {
    roots: [],
    nodes: [
      "condition.all",
      "condition.any",
      "condition.comparison",
      "condition.not",
      "condition.objective-completed",
      "objective.condition",
      "objective.generic",
      "objective.interact-npc",
      "objective.kill-entity",
      "objective.reach-location",
    ],
  },
};

const sorted = (types: readonly string[]) => [...types].sort((a, b) => a.localeCompare(b));

const VIEWPORT = { x: 0, y: 0, zoom: 1 };
const BOOK: FlowBookBody = {
  schemaVersion: 1,
  chapters: [],
  pages: [{ id: "page", label: "Page", chapterId: null }],
};

function extensionNode(id: string, ports: unknown[]): FlowPageNode {
  return {
    id,
    nodeType: EXTENSION_ENTRY_NODE_TYPE,
    x: 0,
    y: 0,
    config: {
      label: "Extension",
      extensionId: "example:extension",
      entryId: "example:entry",
      revision: 1,
      entrySha256: "a".repeat(64),
      origin: "local",
      scopes: ["player"],
      configuration: {},
      ports,
    },
  };
}

const EXTENSION_ACTION_PORTS = [
  { id: "in", direction: "input", channel: "execution", label: "In" },
  { id: "out", direction: "output", channel: "execution", label: "Out" },
];
const EXTENSION_EVENT_PORTS = [{ id: "out", direction: "output", channel: "execution", label: "Out" }];

function nodeOf(id: string, nodeType: string): FlowPageNode {
  if (nodeType === EXTENSION_ENTRY_NODE_TYPE) return extensionNode(id, EXTENSION_ACTION_PORTS);
  return { id, nodeType, x: 0, y: 0, config: structuredClone(flowPageNodeSpec(nodeType)?.defaultConfig ?? {}) };
}

function pageOf(nodes: FlowPageNode[], edges: FlowPageEdge[]): FlowPageBody {
  return { schemaVersion: 1, pageId: "page", nodes, edges, viewport: VIEWPORT };
}

function edge(source: string, sourcePort: string, target: string, targetPort: string): FlowPageEdge {
  return { id: `${source}-${target}`, source, sourcePort, target, targetPort };
}

function runsAfter(
  rootId: string,
  rootPort: string,
  type: string,
): { nodes: FlowPageNode[]; edges: FlowPageEdge[] } | null {
  const node = nodeOf("target", type);
  const input =
    type === EXTENSION_ENTRY_NODE_TYPE
      ? { id: "in" }
      : flowPageNodeSpec(type)?.ports.find((port) => port.direction === "input" && port.kind === "execution");
  return input ? { nodes: [node], edges: [edge(rootId, rootPort, "target", input.id)] } : null;
}

const globalDiagnostic = (diagnostics: AuthoringResourceDiagnostic[]) =>
  diagnostics.some((diagnostic) => diagnostic.code === "flow-book.global-node-unsupported");

function runsUnderGlobalEvent(type: string): boolean {
  const chain = runsAfter("root", "out", type);
  if (!chain) return false;
  const page = pageOf([nodeOf("root", "event.player-join"), ...chain.nodes], chain.edges);
  const result = compileGlobalGameplayFlowBook(BOOK, [page]);
  return (
    result.graphs.some((graph) => graph.nodes.some((node) => node.id === "target")) &&
    !globalDiagnostic(result.diagnostics)
  );
}

function startsGlobalEvent(type: string): boolean {
  const eventSpec = globalGameplayEventNodeSpec(type);
  const root =
    type === EXTENSION_ENTRY_NODE_TYPE
      ? extensionNode("root", EXTENSION_EVENT_PORTS)
      : { ...nodeOf("root", type), config: structuredClone(eventSpec?.defaultConfig ?? nodeOf("root", type).config) };
  return compileGlobalGameplayFlowBook(BOOK, [pageOf([root], [])]).graphs.length > 0;
}

function runsUnderQuestCompletion(type: string): boolean {
  const chain = runsAfter("quest", "completed", type);
  if (!chain) return false;
  const page = pageOf([nodeOf("quest", "quest"), ...chain.nodes], chain.edges);
  const result = compileQuestCompletionPlans(BOOK, [page]);
  const inPlan = result.plans.some((plan) => plan.nodes.some((node) => node.id === "target"));
  return inPlan && !result.diagnostics.some((diagnostic) => diagnostic.path.endsWith("nodes.target.nodeType"));
}

function startsQuestCompletion(type: string): boolean {
  const quest = nodeOf("quest", "quest");
  const entry = { ...nodeOf("entry", type), config: { questRef: "quest" } };
  const nodes = type === "quest" ? [quest] : [quest, entry];
  const entryPoints = compileQuestCompletionPlans(BOOK, [pageOf(nodes, [])]).plans[0]?.entryPoints ?? [];
  return entryPoints.some((point) => point.nodeId === (type === "quest" ? "quest" : "entry"));
}

function readsAsQuestCondition(type: string): boolean {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const page = pageOf(
    [nodeOf("quest", "quest"), nodeOf("source", type)],
    [edge("source", "out", "quest", "activeWhen")],
  );
  flowConditionForPort([page], "page", "quest", "activeWhen", true, diagnostics);
  return !diagnostics.some((diagnostic) => diagnostic.message === "This node is not a Story predicate.");
}

const PAGE_VOCABULARIES: ReadonlyArray<[keyof typeof EXPECTED, FlowVocabulary]> = [
  ["npc-trigger", "npc-page"],
  ["region-trigger", "region"],
  ["point-trigger", "point"],
  ["spawn-trigger", "spawn"],
];

describe("the table of Vocabularies", () => {
  test.each(Object.keys(EXPECTED) as VocabularyRoot[])("%s lists exactly the pinned types", (root) => {
    expect(sorted(FLOW_VOCABULARIES[root].roots)).toEqual(sorted(EXPECTED[root].roots));
    expect(sorted(FLOW_VOCABULARIES[root].nodes)).toEqual(sorted(EXPECTED[root].nodes));
  });

  test("has one row per Root kind", () => {
    expect(sorted(Object.keys(FLOW_VOCABULARIES))).toEqual(sorted(Object.keys(EXPECTED)));
  });
});

describe("what can run under each Root", () => {
  test("pins every node type of the catalogue", () => {
    expect(CATALOGUE).toHaveLength(96);
  });

  describe.each(PAGE_VOCABULARIES)("%s", (root, vocabulary) => {
    const specs = flowVocabularySpecs(vocabulary).filter((spec) => CATALOGUE.includes(spec.type));

    test("starts only from its triggers", () => {
      const roots = specs.filter((spec) => spec.category === "event").map((spec) => spec.type);
      expect(sorted(roots)).toEqual(sorted(EXPECTED[root].roots));
    });

    test("runs the actions and conditions of its vocabulary", () => {
      const nodes = specs.filter((spec) => spec.category !== "event").map((spec) => spec.type);
      expect(sorted(nodes)).toEqual(sorted(EXPECTED[root].nodes));
    });
  });

  describe("global-event", () => {
    test("starts from the gameplay events and extension events", () => {
      expect(sorted(CATALOGUE.filter(startsGlobalEvent))).toEqual(sorted(EXPECTED["global-event"].roots));
    });

    test("runs the actions, the If / Else and extension actions, never a Quest reward", () => {
      expect(sorted(CATALOGUE.filter(runsUnderGlobalEvent))).toEqual(sorted(EXPECTED["global-event"].nodes));
    });

    test("refuses a Quest reward with its own code", () => {
      for (const type of ["action.quest-reward-item", "action.quest-reward-experience"]) {
        const chain = runsAfter("root", "out", type);
        const page = pageOf([nodeOf("root", "event.player-join"), ...(chain?.nodes ?? [])], chain?.edges ?? []);
        expect(globalDiagnostic(compileGlobalGameplayFlowBook(BOOK, [page]).diagnostics)).toBe(true);
      }
    });
  });

  describe("global-event and NPC actions", () => {
    test.each(NPC_ACTIONS)("refuses %s because a global event has no NPC", (type) => {
      const chain = runsAfter("root", "out", type);
      const page = pageOf([nodeOf("root", "event.player-join"), ...(chain?.nodes ?? [])], chain?.edges ?? []);
      const { diagnostics } = compileGlobalGameplayFlowBook(BOOK, [page]);
      const refusal = diagnostics.find((diagnostic) => diagnostic.code === "flow-book.global-node-unsupported");
      expect(refusal?.message).toBe("A global event has no NPC, so this action cannot run after it.");
    });
  });

  describe("quest-completion", () => {
    test("starts from the Quest and from On Quest Completed", () => {
      expect(sorted(CATALOGUE.filter(startsQuestCompletion))).toEqual(sorted(EXPECTED["quest-completion"].roots));
    });

    test("runs the supported actions and the If / Else", () => {
      expect(sorted(CATALOGUE.filter(runsUnderQuestCompletion))).toEqual(
        sorted([...COMPLETION_ACTIONS, "condition.gate"]),
      );
    });

    test.each(COMPLETION_VALUE_CONDITIONS)("lists %s as a node of the plan", (type) => {
      expect(vocabularyRuns("quest-completion", type)).toBe(true);
    });

    test.each(COMPLETION_VALUE_CONDITIONS)("reports no unsupported node for %s feeding an If / Else", (type) => {
      const page = pageOf(
        [nodeOf("quest", "quest"), nodeOf("gate", "condition.gate"), nodeOf("source", type)],
        [edge("quest", "completed", "gate", "in"), edge("source", "condition", "gate", "condition")],
      );
      const codes = compileQuestCompletionPlans(BOOK, [page]).diagnostics.map((diagnostic) => diagnostic.code);
      expect(codes).not.toContain("flow-book.completion-node-unsupported");
    });

    test("names an unsupported action and an unsupported node differently", () => {
      const action = runsAfter("quest", "completed", "action.particle");
      const refused = compileQuestCompletionPlans(BOOK, [
        pageOf([nodeOf("quest", "quest"), ...(action?.nodes ?? [])], action?.edges ?? []),
      ]);
      expect(refused.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
        "flow-book.completion-action-unsupported",
      ]);
    });
  });

  describe("quest-condition", () => {
    test("reads only Story predicates and Objectives", () => {
      expect(sorted(CATALOGUE.filter(readsAsQuestCondition))).toEqual(sorted(EXPECTED["quest-condition"].nodes));
    });
  });
});
