import { describe, expect, test } from "bun:test";
import { followsNpcName, npcPageName } from "./npc-page";

const npc = (name: string) => ({
  id: "npc",
  nodeType: "npc",
  x: 0,
  y: 0,
  config: { label: "Label", key: "server:npc", definition: { name } },
});

describe("npcPageName", () => {
  test("names the page after its NPC whatever else the page holds", () => {
    const reward = { id: "reward", nodeType: "action.quest-reward-item", config: {}, x: 0, y: 0 };
    const quest = { id: "quest", nodeType: "quest", config: { title: "Errand" }, x: 0, y: 0 };
    expect(npcPageName({ nodes: [npc("Guardia")] })).toBe("Guardia");
    expect(npcPageName({ nodes: [npc("Guardia"), reward, quest] })).toBe("Guardia");
  });

  test("has no name without exactly one NPC", () => {
    expect(npcPageName({ nodes: [] })).toBeNull();
    expect(npcPageName({ nodes: [npc("Guardia"), { ...npc("Soldato"), id: "second" }] })).toBeNull();
  });
});

describe("followsNpcName", () => {
  test("only a generated page that no Quest named follows its NPC", () => {
    expect(followsNpcName({ generatedName: true })).toBe(true);
    expect(followsNpcName({ generatedName: true, questNodeId: "quest" })).toBe(false);
    expect(followsNpcName({ generatedName: false })).toBe(false);
    expect(followsNpcName({})).toBe(false);
  });
});
