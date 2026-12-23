import { describe, expect, test } from "bun:test";
import type { FlowPageBody } from "../flow";
import { installChapter, type PortableChapterDocument } from "./chapter-document";
import { incompatibleConnections, type CompatibilityPage, type ProposedConnection } from "./connection-compatibility";
import { applyPageNodeCommands, newNpcPlacementCommands } from "./node-commands";
import { newNpcPage, newPopulationPage, withCrowdInhabitant, type NpcPageBody } from "./npc-page";
import { newPointPage, newRegionPage, newSpawnPage } from "./place-page";
import { convertExplicitPage } from "./migrations/explicit-page";
import {
  createQuestFlowPage,
  expandSmartObjectiveFlow,
  updateQuestFlowPages,
  type FlowQuestDraft,
} from "../quest-flow";
import type { StoryCondition } from "../story";

let counter = 0;
const newId = () => `id-${++counter}`;

function pageOf(content: Pick<NpcPageBody, "nodes" | "edges" | "viewport">): NpcPageBody {
  return { schemaVersion: 1, pageId: "generated", ...structuredClone(content) };
}

function expectCompatible(page: CompatibilityPage<ProposedConnection>) {
  expect(incompatibleConnections(page)).toEqual([]);
}

describe("the pages the Studio and the engine generate hold no incompatible connection", () => {
  test("an NPC page, drawn on the map or not", () => {
    expectCompatible(newNpcPage({ label: "Guard", key: "example:guard", newId }));
    const drawn = newNpcPage({
      label: "Guard",
      key: "example:guard",
      newId,
      placement: { world: "world", position: { x: 1, z: 2 } },
    });
    expect(drawn.nodes.some((node) => node.nodeType === "placement")).toBe(true);
    expectCompatible(drawn);
  });

  test("a population page, with an inhabitant", () => {
    const created = newPopulationPage({ label: "Crowd", region: "example:square", module: "crowd", newId });
    expectCompatible(created);
    const page: NpcPageBody = { schemaVersion: 1, pageId: "population", ...created };
    expectCompatible(withCrowdInhabitant(page, 0, { name: "Villager" }));
  });

  test("a Region page, with or without its area", () => {
    expectCompatible(newRegionPage({ label: "Square", key: "example:square", newId }));
    const area = {
      world: "world",
      vertices: [
        { x: 0, z: 0 },
        { x: 4, z: 0 },
        { x: 4, z: 4 },
      ],
    };
    expectCompatible(newRegionPage({ label: "Square", key: "example:square", newId, area }));
  });

  test("a Point page and a Spawn page", () => {
    const point = { label: "Well", key: "example:well", world: "world", x: 1, z: 2, newId };
    expectCompatible(newPointPage(point));
    expectCompatible(newSpawnPage({ ...point, label: "Gate", key: "example:gate" }));
  });

  test("the placement the Studio binds to an NPC", () => {
    const page = pageOf(newNpcPage({ label: "Guard", key: "example:guard", newId }));
    const subject = page.nodes.find((node) => node.nodeType === "npc");
    if (!subject) throw new Error("The NPC page has no NPC node");
    const commands = newNpcPlacementCommands({
      subject,
      placementCount: 0,
      label: "Post",
      world: "world",
      position: { x: 1, z: 2 },
      nodeId: "placement",
      edgeId: "binding",
    });
    expectCompatible(applyPageNodeCommands(page, commands));
  });

  test("a chapter installed from a compatible document keeps its connections compatible", () => {
    const content = newNpcPage({ label: "Guard", key: "example:guard", newId });
    const document: PortableChapterDocument = {
      schemaVersion: 1,
      label: "Chapter",
      pages: [{ label: "Guard", nodes: content.nodes, edges: content.edges as FlowPageBody["edges"] }],
      variables: [],
      requirements: [],
      advancedQuests: [],
    };
    const installed = installChapter(document, { storyResources: new Map(), newId });
    expect(installed.pages).toHaveLength(1);
    for (const page of installed.pages) expectCompatible(page.body);
  });

  test("a page converted from the explicit-port form", () => {
    const source = pageOf(newNpcPage({ label: "Guard", key: "example:guard", newId }));
    const converted = convertExplicitPage(source);
    if (!converted.ok) throw new Error("The conversion refused a generated page");
    expectCompatible(converted.page);
  });
});

describe("the Quest pages the Quests section generates hold no incompatible connection", () => {
  const started: StoryCondition = {
    op: "eq",
    left: { kind: "variable", variableKey: "example:started" },
    right: { kind: "literal", value: true },
  };
  const gold = (op: "gte" | "lt"): StoryCondition => ({
    op,
    left: { kind: "variable", variableKey: "example:gold" },
    right: { kind: "literal", value: 10 },
  });
  const nested: StoryCondition = {
    op: "and",
    conditions: [started, { op: "or", conditions: [gold("gte"), { op: "not", condition: gold("lt") }] }],
  };
  const objectives: FlowQuestDraft["objectives"] = [
    {
      key: "rats",
      publicAlias: "rats",
      type: "kill-entity",
      name: "Kill rats",
      entityType: "minecraft:zombie",
      target: 5,
    },
    { key: "elder", publicAlias: "elder", type: "interact-npc", name: "Talk to the elder", npcKey: "example:elder" },
    {
      key: "cellar",
      publicAlias: "cellar",
      type: "reach-location",
      name: "Find the cellar",
      target: { kind: "region", key: "example:cellar" },
    },
    {
      key: "coins",
      publicAlias: "coins",
      type: "condition",
      name: "Collect coins",
      visibleWhen: started,
      completedWhen: gold("gte"),
    },
  ];
  const rewards: FlowQuestDraft["rewards"] = [
    { key: "example:bread", type: "item", itemKey: "minecraft:bread", amount: 3 },
    { key: "example:xp", type: "experience", mode: "points", amount: 50 },
  ];
  const draft = (extra: Partial<FlowQuestDraft>): FlowQuestDraft => ({
    title: "Rat hunt",
    publicAlias: "rat_hunt",
    objectives: [],
    rewards: [],
    ...extra,
  });
  const create = (extra: Partial<FlowQuestDraft>) =>
    createQuestFlowPage({ pageId: "quest-page", nodeId: "quest", questKey: "example:rat-hunt", body: draft(extra) });

  test.each([
    ["an empty draft", {}, 0],
    ["an activation and a completion condition", { activation: started, completion: gold("gte") }, 2],
    ["nested all, any and not conditions", { activation: nested, completion: nested }, 8],
    ["every kind of Objective with a reward chain", { activation: started, objectives, rewards }, 8],
    ["sequential Objectives", { objectiveMode: "sequential" as const, objectives, rewards }, 8],
  ])("a Quest created from %s", (_name, extra, edges) => {
    const page = create(extra);
    expect(page.edges.length).toBeGreaterThanOrEqual(edges);
    expectCompatible(page);
  });

  test("a Quest edited again, with Objectives and rewards added, changed and dropped", () => {
    const created = create({ activation: started, objectives, rewards });
    const first = updateQuestFlowPages([created], "quest", draft({ activation: nested, objectives, rewards }));
    expect(first.pages).toHaveLength(1);
    for (const page of first.pages) expectCompatible(page);
    const second = updateQuestFlowPages(
      first.pages,
      "quest",
      draft({ activation: started, objectives: objectives.slice(0, 2), rewards: rewards.slice(1) }),
    );
    for (const page of second.pages) expectCompatible(page);
  });

  test("an Objective expanded into basic nodes under a global event", () => {
    const created = create({ activation: started, objectives: objectives.slice(0, 3), rewards });
    const edited = updateQuestFlowPages(
      [created],
      "quest",
      draft({ activation: started, objectives: objectives.slice(0, 3), rewards }),
    );
    const objectiveIds = edited.pages.flatMap((page) =>
      page.nodes.filter((node) => node.nodeType.startsWith("objective.")).map((node) => node.id),
    );
    expect(objectiveIds).toHaveLength(3);
    let pages = edited.pages;
    for (const id of objectiveIds) {
      const expanded = expandSmartObjectiveFlow(pages, id);
      expect(expanded.generatedNodeIds.length).toBeGreaterThan(0);
      pages = expanded.pages;
    }
    for (const page of pages) expectCompatible(page);
  });
});
