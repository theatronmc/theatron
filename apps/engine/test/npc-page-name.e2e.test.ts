import { expect, test } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import { withCommunity } from "./community.ts";
import { npcPageSession, type StoredRow } from "./npc-page.ts";

async function npcPageFixture(app: NestExpressApplication) {
  const { send, base, pageId, pageRow, bookRow } = await npcPageSession(app, "Naming");
  const revisions = { page: pageRow.lockVersion, book: bookRow.lockVersion };
  const commands = async (list: object[]) => {
    const result = await send("POST", `${base}/node-commands`, {
      requestId: crypto.randomUUID(),
      pageId,
      expectedPageRevision: revisions.page,
      expectedBookRevision: revisions.book,
      commands: list,
    });
    if (result.status === 200) {
      revisions.page = Number(result.json.pageRevision ?? revisions.page + 1);
      revisions.book = Number(result.json.bookRevision ?? revisions.book);
    }
    return result;
  };
  const read = async () =>
    (await send("GET", `/api/tenants/authoring/components/${pageRow.id}`)).json as unknown as StoredRow;
  const addReward = async () => {
    const reward = crypto.randomUUID();
    const added = await commands([
      { type: "node.create", node: { id: reward, nodeType: "action.quest-reward-item", config: {}, x: 0, y: 0 } },
    ]);
    expect(added.status).toBe(200);
    return reward;
  };
  return { commands, read, addReward, pageRow };
}

test("Removing a node from outside the NPC vocabulary saves a page named after its NPC", () =>
  withCommunity(async (app) => {
    const { commands, read, addReward } = await npcPageFixture(app);
    const reward = await addReward();
    const removed = await commands([{ type: "node.remove", nodeId: reward }]);
    expect(removed.status).toBe(200);
    expect((await read()).label).toBe("Prova");
  }));

test("A page named after its NPC follows the NPC's rename while it holds a node from outside the NPC vocabulary", () =>
  withCommunity(async (app) => {
    const { commands, read, addReward } = await npcPageFixture(app);
    await addReward();
    const npc = (await read()).body.nodes.find((node) => node.nodeType === "npc");
    if (!npc) throw new Error("The NPC page has no NPC node");
    const definition = { ...(npc.config.definition as Record<string, unknown>), name: "Guardia" };
    const renamed = await commands([{ type: "node.configure", nodeId: npc.id, config: { ...npc.config, definition } }]);
    expect(renamed.status).toBe(200);
    expect((await read()).label).toBe("Guardia");
  }));

test("A page whose label fell behind its NPC's name catches up on the next save", () =>
  withCommunity(async (app) => {
    const { commands, read, addReward, pageRow } = await npcPageFixture(app);
    await addReward();
    await app
      .get(DataSource)
      .query("UPDATE composition_components SET label = $1 WHERE id = $2", ["Vecchio", pageRow.id]);
    const moved = await commands([{ type: "page.viewport", viewport: { x: 10, y: 20, zoom: 1 } }]);
    expect(moved.status).toBe(200);
    expect((await read()).label).toBe("Prova");
  }));
