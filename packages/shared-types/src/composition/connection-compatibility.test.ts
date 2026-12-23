import { describe, expect, test } from "bun:test";
import { createQuestFlowPage, type FlowQuestDraft } from "../quest-flow";
import {
  FLOW_PAGE_NODE_SPECS,
  flowPageNodeSpec,
  flowPageNodeSpecFor,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageNode,
  type FlowPortSpec,
} from "../flow";
import {
  checkConnection,
  filterCompatibleEdges,
  incompatibleConnections,
  incompatibleNewConnections,
  repeatedNewConditions,
  type ConnectionCheck,
  type Incompatibility,
} from "./connection-compatibility";
import { EXTENSION_ENTRY_NODE_TYPE } from "../flow-extension-node";
import { FLOW_VOCABULARIES, vocabularyRuns, vocabularyStarts, type VocabularyRoot } from "../flow-vocabulary";
import type { CharacterPageBody } from "./character-page";
import { NODE_FAMILIES, nodeFamily } from "./families";
import { NPC_PAGE_TRIGGERS, POINT_PAGE_TRIGGERS, REGION_PAGE_TRIGGERS, SPAWN_PAGE_TRIGGERS } from "./page-triggers";

function node(id: string, nodeType: string): FlowPageNode {
  const config = flowPageNodeSpec(nodeType)?.defaultConfig ?? nodeFamily(nodeType)?.defaultConfig ?? {};
  return { id, nodeType, x: 0, y: 0, config: structuredClone({ ...config }) };
}

function edge(source: string, sourcePort: string, target: string, targetPort: string): FlowPageEdge {
  return { id: `${source}.${sourcePort}-${target}.${targetPort}`, source, sourcePort, target, targetPort };
}

const run = (from: string, to: string) => edge(from, "out", to, "in");

function extensionNode(id: string, ports: object[]): FlowPageNode {
  const snapshot = {
    label: "Outside",
    extensionId: "example:extension",
    entryId: "example:entry",
    revision: 1,
    entrySha256: "a".repeat(64),
    origin: "local",
    scopes: ["player"],
    configuration: {},
    ports,
  };
  return { id, nodeType: "extension.entry", x: 0, y: 0, config: snapshot };
}

function page(nodes: FlowPageNode[], edges: FlowPageEdge[] = []): FlowPageBody {
  return { schemaVersion: 1, pageId: "page", nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } };
}

function reasonOf(nodeId: string, nodeType: string, rootId: string, rootKind: VocabularyRoot): Incompatibility {
  return { nodeId, nodeType, rootId, rootKind };
}

function incompatible(nodeId: string, nodeType: string, rootId: string, rootKind: VocabularyRoot): ConnectionCheck {
  return { compatible: false, reason: reasonOf(nodeId, nodeType, rootId, rootKind) };
}

describe("checkConnection", () => {
  const npcTrigger = node("trigger", "event.npc-right-click");

  test("accepts a node that can run under the Root", () => {
    const give = node("give", "action.player-give-item");
    expect(checkConnection(page([npcTrigger, give]), run("trigger", "give"))).toEqual({ compatible: true });
  });

  test("refuses a Quest reward right after an NPC trigger and names it", () => {
    const reward = node("reward", "action.quest-reward-item");
    expect(checkConnection(page([npcTrigger, reward]), run("trigger", "reward"))).toEqual(
      incompatible("reward", "action.quest-reward-item", "trigger", "npc-trigger"),
    );
  });

  test("refuses a Quest reward that sits three nodes after the connection and names that node", () => {
    const chain = [
      node("greet", "action.message"),
      node("check", "condition.gate"),
      node("count", "action.variable-set"),
      node("reward", "action.quest-reward-experience"),
    ];
    const edges = [run("greet", "check"), run("check", "count"), run("count", "reward")];
    expect(checkConnection(page([npcTrigger, ...chain], edges), run("trigger", "greet"))).toEqual(
      incompatible("reward", "action.quest-reward-experience", "trigger", "npc-trigger"),
    );
  });

  test("accepts a chain with no Root upstream, whatever it holds", () => {
    const nodes = [node("first", "action.message"), node("reward", "action.quest-reward-item")];
    expect(checkConnection(page(nodes), run("first", "reward"))).toEqual({ compatible: true });
  });

  test("reads a port the page leaves out as the node's default", () => {
    const reward = node("reward", "action.quest-reward-item");
    const bare = { id: "bare", source: "trigger", target: "reward" };
    const character: CharacterPageBody = { ...page([npcTrigger, reward]), edges: [bare] };
    expect(checkConnection(character, bare)).toEqual(
      incompatible("reward", "action.quest-reward-item", "trigger", "npc-trigger"),
    );
  });

  test("accepts a connection whose endpoints are not on the page", () => {
    expect(checkConnection(page([npcTrigger]), run("trigger", "missing"))).toEqual({ compatible: true });
  });

  describe("with several Roots upstream", () => {
    const quest = node("quest", "quest");
    const shared = node("shared", "action.message");
    const edges = [run("trigger", "shared"), edge("quest", "completed", "shared", "in")];
    const both = page(
      [npcTrigger, quest, shared, node("item", "action.player-give-item"), node("reward", "action.quest-reward-item")],
      edges,
    );

    test("accepts what every Root allows", () => {
      expect(checkConnection(both, run("shared", "item"))).toEqual({ compatible: true });
    });

    test("refuses what one Root refuses and names that Root", () => {
      expect(checkConnection(both, run("shared", "reward"))).toEqual(
        incompatible("reward", "action.quest-reward-item", "trigger", "npc-trigger"),
      );
    });

    test("accepts a Quest reward that only the Quest's completion reaches", () => {
      expect(checkConnection(both, edge("quest", "completed", "reward", "in"))).toEqual({ compatible: true });
    });
  });

  describe("on an NPC page that holds a Quest", () => {
    const nodes = [
      node("npc", "npc"),
      npcTrigger,
      node("quest", "quest"),
      node("reward", "action.quest-reward-item"),
      node("greet", "action.message"),
    ];
    const bound = [edge("npc", "npc", "trigger", "npc")];
    const npcPage = page(nodes, bound);

    test("treats the Quest's completion as its own Root, as on a free page", () => {
      expect(checkConnection(npcPage, edge("quest", "completed", "reward", "in"))).toEqual({ compatible: true });
    });

    test("still refuses the same reward after the NPC trigger", () => {
      expect(checkConnection(npcPage, run("trigger", "reward"))).toEqual(
        incompatible("reward", "action.quest-reward-item", "trigger", "npc-trigger"),
      );
    });

    test("lets the completion reach what the Quest page allows after an NPC trigger", () => {
      expect(checkConnection(npcPage, edge("quest", "completed", "greet", "in"))).toEqual({ compatible: true });
    });
  });

  test("tells a Region trigger of a page from the global event of the same name", () => {
    const reward = node("reward", "action.quest-reward-item");
    const place = page([node("region", "region"), node("enter", "event.region-player-enter"), reward]);
    const global = page([node("enter", "event.region-enter"), reward]);
    expect(checkConnection(place, run("enter", "reward"))).toEqual(
      incompatible("reward", "action.quest-reward-item", "enter", "region-trigger"),
    );
    expect(checkConnection(global, run("enter", "reward"))).toEqual(
      incompatible("reward", "action.quest-reward-item", "enter", "global-event"),
    );
  });

  describe("into the conditions of a Quest", () => {
    const quest = node("quest", "quest");
    const all = node("all", "condition.all");
    const outside = extensionNode("outside", [
      { id: "result", direction: "output", channel: "condition", label: "Result" },
    ]);

    test("accepts a Condition and the Objectives that count towards completion", () => {
      const nodes = [quest, node("check", "condition.comparison"), all, node("objective", "objective.generic")];
      const fed = page(nodes, [edge("objective", "completed", "all", "conditions")]);
      expect(checkConnection(fed, edge("check", "condition", "quest", "activeWhen"))).toEqual({ compatible: true });
      expect(checkConnection(fed, edge("all", "condition", "quest", "completedWhen"))).toEqual({ compatible: true });
    });

    test("refuses a node the Vocabulary of Quest conditions does not run", () => {
      expect(checkConnection(page([quest, outside]), edge("outside", "result", "quest", "activeWhen"))).toEqual(
        incompatible("outside", "extension.entry", "quest", "quest-condition"),
      );
    });

    test("refuses it when it feeds the condition from further back", () => {
      const fed = page([quest, outside, all], [edge("outside", "result", "all", "conditions")]);
      expect(checkConnection(fed, edge("all", "condition", "quest", "completedWhen"))).toEqual(
        incompatible("outside", "extension.entry", "quest", "quest-condition"),
      );
    });

    test("refuses it joining a condition that already reaches a Quest", () => {
      const reaching = page([quest, outside, all], [edge("all", "condition", "quest", "completedWhen")]);
      expect(checkConnection(reaching, edge("outside", "result", "all", "conditions"))).toEqual(
        incompatible("outside", "extension.entry", "quest", "quest-condition"),
      );
    });

    test("accepts it where no Quest reads the condition", () => {
      expect(checkConnection(page([outside, all]), edge("outside", "result", "all", "conditions"))).toEqual({
        compatible: true,
      });
    });
  });

  test("does not run the predicate that feeds an If / Else, whatever the Root", () => {
    const nodes = [
      node("join", "event.player-join"),
      node("gate", "condition.gate"),
      node("check", "condition.comparison"),
    ];
    const fed = page(nodes, [edge("check", "condition", "gate", "condition")]);
    expect(checkConnection(fed, run("join", "gate"))).toEqual({ compatible: true });
    expect(checkConnection(page(nodes), edge("check", "condition", "gate", "condition"))).toEqual({ compatible: true });
  });

  describe("into an If / Else", () => {
    const gate = node("gate", "condition.gate");
    const all = node("all", "condition.all");
    const check = node("check", "condition.comparison");
    const objective = node("objective", "objective.generic");
    const outside = extensionNode("outside", [
      { id: "result", direction: "output", channel: "condition", type: { kind: "boolean" }, label: "Result" },
    ]);
    const started = (root: FlowPageNode, from = "out") =>
      page([root, gate, all, check, objective, outside], [edge(root.id, from, "gate", "in")]);
    const underNpc = started(npcTrigger);

    test("accepts every value condition under an NPC trigger, through either port name", () => {
      const nested = page(underNpc.nodes, [...underNpc.edges, edge("check", "out", "all", "conditions")]);
      for (const port of ["condition", "in"]) {
        expect(checkConnection(nested, edge("all", "out", "gate", port))).toEqual({ compatible: true });
        expect(checkConnection(nested, edge("check", "out", "gate", port))).toEqual({ compatible: true });
      }
    });

    test("refuses an Objective or an extension condition under an NPC trigger, direct or nested", () => {
      const refusal = incompatible("outside", "extension.entry", "trigger", "npc-trigger");
      for (const port of ["condition", "in"])
        expect(checkConnection(underNpc, edge("outside", "result", "gate", port))).toEqual(refusal);
      expect(checkConnection(underNpc, edge("objective", "completed", "gate", "condition"))).toEqual(
        incompatible("objective", "objective.generic", "trigger", "npc-trigger"),
      );
      const nested = page(underNpc.nodes, [...underNpc.edges, edge("outside", "result", "all", "conditions")]);
      expect(checkConnection(nested, edge("all", "out", "gate", "condition"))).toEqual(refusal);
    });

    test("refuses joining an NPC trigger to an If / Else that already reads such a condition", () => {
      const fed = page(underNpc.nodes, [edge("outside", "result", "gate", "condition")]);
      expect(checkConnection(fed, run("trigger", "gate"))).toEqual(
        incompatible("outside", "extension.entry", "trigger", "npc-trigger"),
      );
    });

    test("refuses an extension condition that reaches the If / Else through a group, under a global event", () => {
      const global = started(node("join", "event.player-join"));
      const refusal = incompatible("outside", "extension.entry", "join", "global-event");
      const grouped = page(global.nodes, [...global.edges, edge("outside", "result", "all", "conditions")]);
      expect(checkConnection(grouped, edge("all", "out", "gate", "condition"))).toEqual(refusal);
      const read = page(global.nodes, [...global.edges, edge("all", "out", "gate", "condition")]);
      expect(checkConnection(read, edge("outside", "result", "all", "conditions"))).toEqual(refusal);
    });

    test("accepts both under a global event, and only the Objective after a Quest's completion", () => {
      const global = started(node("join", "event.player-join"));
      const completion = started(node("quest", "quest"), "completed");
      const fromOutside = edge("outside", "result", "gate", "condition");
      const fromObjective = edge("objective", "completed", "gate", "condition");
      expect(checkConnection(global, fromOutside)).toEqual({ compatible: true });
      expect(checkConnection(global, fromObjective)).toEqual({ compatible: true });
      expect(checkConnection(completion, fromObjective)).toEqual({ compatible: true });
      expect(checkConnection(completion, fromOutside)).toEqual(
        incompatible("outside", "extension.entry", "quest", "quest-completion"),
      );
    });
  });
});

describe("incompatibleConnections", () => {
  const nodes = [
    node("trigger", "event.npc-right-click"),
    node("greet", "action.message"),
    node("give", "action.player-give-item"),
    node("reward", "action.quest-reward-item"),
  ];

  test("lists every connection on the way from a Root to a node it cannot run", () => {
    const toGreet = run("trigger", "greet");
    const toReward = run("greet", "reward");
    const reason = reasonOf("reward", "action.quest-reward-item", "trigger", "npc-trigger");
    expect(incompatibleConnections(page(nodes, [toGreet, toReward, run("trigger", "give")]))).toEqual([
      { edge: toGreet, reason },
      { edge: toReward, reason },
    ]);
  });

  test("lists nothing on a page whose chains all run under their Roots", () => {
    expect(incompatibleConnections(page(nodes, [run("trigger", "greet"), run("greet", "give")]))).toEqual([]);
  });

  test("lists nothing where no Root starts the chain", () => {
    expect(incompatibleConnections(page(nodes, [run("greet", "reward")]))).toEqual([]);
  });
});

describe("filterCompatibleEdges", () => {
  const nodes = [
    node("trigger", "event.npc-right-click"),
    node("greet", "action.message"),
    node("give", "action.player-give-item"),
    node("reward", "action.quest-reward-item"),
  ];

  test("keeps the compatible edges and drops the others", () => {
    const fine = run("trigger", "give");
    const refused = run("trigger", "reward");
    expect(filterCompatibleEdges(page(nodes), [fine, refused])).toEqual([fine]);
  });

  test("drops the edge that feeds the refused node and keeps the one that only leads to it, whatever the order", () => {
    const feeds = run("trigger", "greet");
    const refused = run("greet", "reward");
    for (const pasted of [
      [refused, feeds],
      [feeds, refused],
    ])
      expect(filterCompatibleEdges(page(nodes), pasted)).toEqual([feeds]);
  });

  test("keeps an edge that is fine on its own when a pasted edge after it carries the chain into a refused node", () => {
    const global = [node("join", "event.player-join"), node("message", "action.message")];
    const movement = node("movement", "action.npc-movement");
    const feeds = run("join", "message");
    const refused = run("message", "movement");
    for (const pasted of [
      [feeds, refused],
      [refused, feeds],
    ])
      expect(filterCompatibleEdges(page([...global, movement]), pasted)).toEqual([feeds]);
  });

  test("keeps the earlier of two pasted edges that only fail together", () => {
    const old = page([...nodes, node("later", "action.message")], [run("greet", "reward")]);
    const first = run("trigger", "later");
    const second = run("later", "greet");
    expect(filterCompatibleEdges(old, [first, second])).toEqual([first]);
  });

  test("judges a pasted edge together with the connections already on the page", () => {
    const existing = page(nodes, [run("trigger", "greet")]);
    const fine = run("greet", "give");
    expect(filterCompatibleEdges(existing, [fine, run("greet", "reward")])).toEqual([fine]);
  });

  test("keeps everything when every edge is compatible", () => {
    const pasted = [run("trigger", "greet"), run("greet", "give")];
    expect(filterCompatibleEdges(page(nodes), pasted)).toEqual(pasted);
  });

  test("drops the condition an If / Else cannot read and keeps the If / Else in its chain", () => {
    const objective = node("objective", "objective.generic");
    const gated = [node("trigger", "event.npc-right-click"), node("gate", "condition.gate"), objective];
    const feeds = run("trigger", "gate");
    const refused = edge("objective", "completed", "gate", "condition");
    for (const pasted of [
      [feeds, refused],
      [refused, feeds],
    ])
      expect(filterCompatibleEdges(page(gated), pasted)).toEqual([feeds]);
  });
});

describe("a second condition on an If / Else", () => {
  const nodes = [
    node("join", "event.player-join"),
    node("gate", "condition.gate"),
    node("all", "condition.all"),
    node("first", "condition.comparison"),
    node("second", "condition.comparison"),
    extensionNode("outside", [
      { id: "result", direction: "output", channel: "condition", label: "Result", type: { kind: "boolean" } },
    ]),
  ];
  const start = run("join", "gate");
  const first = edge("first", "condition", "gate", "in");
  const second = edge("second", "condition", "gate", "condition");
  const outside = edge("outside", "result", "gate", "in");

  test("is found when the page gains it, whichever input and kind of node it comes from", () => {
    expect(repeatedNewConditions(page(nodes, [start, first]), page(nodes, [start, first, second]))).toEqual([second]);
    expect(repeatedNewConditions(null, page(nodes, [start, outside, first]))).toEqual([first]);
  });

  test("is found when it repeats the condition that is there", () => {
    const again = { ...first, id: "again" };
    expect(repeatedNewConditions(page(nodes, [first]), page(nodes, [first, again]))).toEqual([again]);
  });

  test("is not judged on a page that already had both, nor when one replaces the other", () => {
    const old = page(nodes, [first, second]);
    expect(repeatedNewConditions(old, page(nodes, [...old.edges, start]))).toEqual([]);
    expect(repeatedNewConditions(page(nodes, [start, first]), page(nodes, [start, second]))).toEqual([]);
  });

  test("is dropped from a paste, on an If / Else that is pasted and on one already fed", () => {
    expect(filterCompatibleEdges(page(nodes), [start, outside, first])).toEqual([start, outside]);
    expect(filterCompatibleEdges(page(nodes, [start, first]), [second])).toEqual([]);
  });

  test("does not take the place of a first one that is refused", () => {
    const objective = node("objective", "objective.generic");
    const gated = [node("trigger", "event.npc-right-click"), ...nodes, objective];
    const refused = edge("objective", "completed", "gate", "condition");
    const feeds = run("trigger", "gate");
    expect(filterCompatibleEdges(page(gated), [feeds, refused, first])).toEqual([feeds, first]);
  });

  test("leaves an extension condition refused when it also reaches the If / Else through a group", () => {
    const grouped = [outside, edge("outside", "result", "all", "conditions"), edge("all", "condition", "gate", "in")];
    const reason = reasonOf("outside", "extension.entry", "join", "global-event");
    expect(incompatibleNewConnections(page(nodes, grouped), page(nodes, [...grouped, start]))).toEqual([
      { edge: start, reason },
    ]);
    expect(checkConnection(page(nodes, [outside]), start)).toEqual({ compatible: true });
  });
});

describe("incompatibleNewConnections", () => {
  const nodes = [
    node("trigger", "event.npc-right-click"),
    node("greet", "action.message"),
    node("give", "action.player-give-item"),
    node("reward", "action.quest-reward-item"),
  ];
  const reason = reasonOf("reward", "action.quest-reward-item", "trigger", "npc-trigger");

  test("refuses every incompatible connection of a page that had none before", () => {
    const toReward = run("trigger", "reward");
    expect(incompatibleNewConnections(null, page(nodes, [run("trigger", "give"), toReward]))).toEqual([
      { edge: toReward, reason },
    ]);
  });

  test("lets a compatible connection through", () => {
    expect(incompatibleNewConnections(page(nodes), page(nodes, [run("trigger", "give")]))).toEqual([]);
  });

  test("refuses an incompatible connection that the page gains", () => {
    const toReward = run("trigger", "reward");
    expect(incompatibleNewConnections(page(nodes), page(nodes, [toReward]))).toEqual([{ edge: toReward, reason }]);
  });

  test("never checks a connection the page already had", () => {
    const old = page(nodes, [run("trigger", "reward")]);
    expect(incompatibleNewConnections(old, old)).toEqual([]);
    const panned: FlowPageBody = { ...old, viewport: { x: 5, y: 5, zoom: 1 } };
    expect(incompatibleNewConnections(old, panned)).toEqual([]);
  });

  test("keeps an old incompatible connection quiet while a compatible one is added next to it", () => {
    const old = page(nodes, [run("trigger", "reward")]);
    const next = page(nodes, [...old.edges, run("trigger", "give")]);
    expect(incompatibleNewConnections(old, next)).toEqual([]);
  });

  test("still judges a new connection that feeds a chain holding an old incompatible node", () => {
    const old = page(nodes, [run("greet", "reward"), run("trigger", "give")]);
    const joined = run("trigger", "greet");
    expect(incompatibleNewConnections(old, page(nodes, [...old.edges, joined]))).toEqual([{ edge: joined, reason }]);
  });

  test("treats a connection that keeps its id but changes its target as new", () => {
    const before = { ...run("trigger", "give"), id: "kept" };
    const moved = { ...run("trigger", "reward"), id: "kept" };
    expect(incompatibleNewConnections(page(nodes, [before]), page(nodes, [moved]))).toEqual([{ edge: moved, reason }]);
  });

  test("treats a connection that keeps its id but changes a port as new", () => {
    const before = { ...run("trigger", "reward"), id: "kept", targetPort: "elsewhere" };
    const rewired = { ...before, targetPort: "in" };
    expect(incompatibleNewConnections(page(nodes, [before]), page(nodes, [rewired]))).toEqual([
      { edge: rewired, reason },
    ]);
  });

  test("does not call a connection new because its id changed", () => {
    const old = page(nodes, [{ ...run("trigger", "reward"), id: "before" }]);
    const renamed = page(nodes, [{ ...run("trigger", "reward"), id: "after" }]);
    expect(incompatibleNewConnections(old, renamed)).toEqual([]);
  });

  test("reads a port the page leaves out as the node's default", () => {
    const bare = { id: "bare", source: "trigger", target: "reward" };
    const old: CharacterPageBody = { ...page(nodes), edges: [bare] };
    expect(incompatibleNewConnections(old, { ...old, edges: [run("trigger", "reward")] })).toEqual([]);
  });

  test("treats a connection as new when one of its nodes changed type under the same id", () => {
    const swapped = nodes.map((entry) => (entry.id === "give" ? node("give", "action.quest-reward-item") : entry));
    const toGive = run("trigger", "give");
    expect(incompatibleNewConnections(page(nodes, [toGive]), page(swapped, [toGive]))).toEqual([
      { edge: toGive, reason: reasonOf("give", "action.quest-reward-item", "trigger", "npc-trigger") },
    ]);
  });

  describe("when an extension entry changes what it is in place", () => {
    const action = [
      { id: "in", direction: "input", channel: "execution", label: "In" },
      { id: "out", direction: "output", channel: "execution", label: "Out" },
    ];
    const event = [{ id: "out", direction: "output", channel: "execution", label: "Out" }];
    const movement = node("movement", "action.npc-movement");
    const leaving = run("entry", "movement");
    const refusal = reasonOf("movement", "action.npc-movement", "entry", "global-event");

    test("treats its outgoing connection as new once an action entry becomes an event entry", () => {
      const before = page([extensionNode("entry", action), movement], [leaving]);
      const after = page([extensionNode("entry", event), movement], [leaving]);
      expect(incompatibleNewConnections(before, after)).toEqual([{ edge: leaving, reason: refusal }]);
    });

    test("treats its connection as new once it becomes another entry of the extension", () => {
      const other = extensionNode("entry", event);
      const swapped = { ...other, config: { ...other.config, entryId: "example:other" } };
      const before = page([extensionNode("entry", event), movement], [leaving]);
      expect(incompatibleNewConnections(before, page([swapped, movement], [leaving]))).toEqual([
        { edge: leaving, reason: refusal },
      ]);
    });

    test("leaves its connection alone while the entry stays what it was", () => {
      const before = page([extensionNode("entry", event), movement], [leaving]);
      expect(incompatibleNewConnections(before, page([extensionNode("entry", event), movement], [leaving]))).toEqual(
        [],
      );
    });
  });

  test("judges the new connections with the old ones in place", () => {
    const old = page(nodes, [run("trigger", "greet")]);
    const toReward = run("greet", "reward");
    expect(incompatibleNewConnections(old, page(nodes, [...old.edges, toReward]))).toEqual([
      { edge: toReward, reason },
    ]);
  });

  test("accepts a removed connection and a page that dropped every edge", () => {
    expect(incompatibleNewConnections(page(nodes, [run("trigger", "reward")]), page(nodes))).toEqual([]);
  });
});

describe("a Quest converted from the Quests section", () => {
  const body: FlowQuestDraft = {
    title: "Rat hunt",
    publicAlias: "rat_hunt",
    activation: {
      op: "eq",
      left: { kind: "variable", variableKey: "example:started" },
      right: { kind: "literal", value: true },
    },
    objectives: [
      {
        key: "rats",
        publicAlias: "rats",
        type: "kill-entity",
        name: "Kill rats",
        entityType: "minecraft:zombie",
        target: 5,
      },
      { key: "elder", publicAlias: "elder", type: "interact-npc", name: "Talk to the elder" },
      {
        key: "cellar",
        publicAlias: "cellar",
        type: "reach-location",
        name: "Find the cellar",
        target: { kind: "region", key: "example:cellar" },
      },
    ],
    rewards: [
      { key: "example:bread", type: "item", itemKey: "minecraft:bread", amount: 3 },
      { key: "example:xp", type: "experience", mode: "points", amount: 50 },
    ],
  };
  const quest = createQuestFlowPage({ pageId: "quest-page", nodeId: "quest", questKey: "example:rat-hunt", body });

  test("holds Objectives, conditions and a reward chain after the completion, all compatible", () => {
    const types = quest.nodes.map((entry) => entry.nodeType);
    expect(types.filter((type) => type.startsWith("objective."))).toHaveLength(3);
    expect(types.filter((type) => type.startsWith("action.quest-reward-"))).toHaveLength(2);
    expect(quest.edges.some((entry) => entry.source === "quest" && entry.sourcePort === "completed")).toBe(true);
    expect(quest.edges.some((entry) => entry.target === "quest" && entry.targetPort === "completedWhen")).toBe(true);
    expect(incompatibleConnections(quest)).toEqual([]);
  });

  test("still refuses a trigger of another kind wired into its reward chain", () => {
    const firstReward = quest.nodes.find((entry) => entry.nodeType.startsWith("action.quest-reward-"));
    const trigger = node("trigger", "event.npc-right-click");
    const wired = {
      ...quest,
      nodes: [...quest.nodes, trigger],
      edges: [...quest.edges, run("trigger", firstReward?.id ?? "")],
    };
    expect(incompatibleConnections(wired).map((entry) => entry.reason.rootId)).toContain("trigger");
  });
});

describe("the Vocabularies as the check reads them", () => {
  const CATALOGUE = [
    ...new Set([
      ...FLOW_PAGE_NODE_SPECS.map((spec) => spec.type),
      ...Object.keys(NODE_FAMILIES),
      ...Object.values(FLOW_VOCABULARIES).flatMap((vocabulary) => [...vocabulary.roots, ...vocabulary.nodes]),
      EXTENSION_ENTRY_NODE_TYPE,
    ]),
  ].sort((a, b) => a.localeCompare(b));

  const ROOTS = [
    ["npc-trigger", "event.npc-right-click", "out"],
    ["region-trigger", "event.region-player-enter", "out"],
    ["point-trigger", "event.point-proximity", "out"],
    ["spawn-trigger", "event.spawn-first-entry", "out"],
    ["global-event", "event.player-join", "out"],
    ["quest-completion", "quest", "completed"],
  ] as const satisfies ReadonlyArray<readonly [VocabularyRoot, string, string]>;

  const EXTENSION_ACTION = [
    { id: "in", direction: "input", channel: "execution", label: "In" },
    { id: "out", direction: "output", channel: "execution", label: "Out" },
  ];
  const EXTENSION_CONDITION = [{ id: "out", direction: "output", channel: "condition", label: "Out" }];

  function candidate(id: string, type: string, extensionPorts: object[]) {
    const placed = type === EXTENSION_ENTRY_NODE_TYPE ? extensionNode(id, extensionPorts) : node(id, type);
    const ports = flowPageNodeSpecFor(placed)?.ports ?? nodeFamily(type)?.ports ?? [];
    return { node: placed, ports };
  }

  const portOf = (ports: readonly FlowPortSpec[], direction: FlowPortSpec["direction"], kind?: FlowPortSpec["kind"]) =>
    ports.find((port) => port.direction === direction && (kind === undefined || port.kind === kind))?.id;

  test.each(ROOTS)("%s runs exactly what its Vocabulary lists", (kind, type, port) => {
    const mismatches: string[] = [];
    let judged = 0;
    for (const nodeType of CATALOGUE) {
      const { node: target, ports } = candidate("target", nodeType, EXTENSION_ACTION);
      const input = portOf(ports, "input", "execution");
      if (!input) continue;
      judged += 1;
      const check = checkConnection(page([node("root", type), target]), edge("root", port, "target", input));
      if (check.compatible !== vocabularyRuns(kind, nodeType)) mismatches.push(nodeType);
    }
    expect(mismatches).toEqual([]);
    expect(judged).toBeGreaterThan(20);
  });

  test("quest-condition reads exactly what its Vocabulary lists", () => {
    const mismatches: string[] = [];
    let judged = 0;
    for (const nodeType of CATALOGUE) {
      const { node: source, ports } = candidate("source", nodeType, EXTENSION_CONDITION);
      const output = portOf(ports, "output");
      if (!output) continue;
      judged += 1;
      const check = checkConnection(
        page([node("quest", "quest"), source]),
        edge("source", output, "quest", "activeWhen"),
      );
      if (check.compatible !== vocabularyRuns("quest-condition", nodeType)) mismatches.push(nodeType);
    }
    expect(mismatches).toEqual([]);
    expect(judged).toBeGreaterThan(20);
  });

  test.each([
    ["npc-trigger", NPC_PAGE_TRIGGERS],
    ["region-trigger", REGION_PAGE_TRIGGERS],
    ["point-trigger", POINT_PAGE_TRIGGERS],
    ["spawn-trigger", SPAWN_PAGE_TRIGGERS],
  ] as const)("every %s of a page starts that Vocabulary", (kind, triggers) => {
    for (const trigger of triggers) expect(vocabularyStarts(kind, trigger.runtimeType)).toBe(true);
  });
});
