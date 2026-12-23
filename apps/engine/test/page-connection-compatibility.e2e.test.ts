import { expect, test } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import {
  CONTENT_KIND,
  flowPageNodeSpec,
  newNpcPage,
  type PortableChapterDocument,
} from "@apeyron-engineering/shared-types";
import { ChapterInstallRepository } from "engine/modules/authoring/database/repositories/chapter-install.repository.ts";
import { TenantContextService } from "engine/modules/tenancy";
import { withCommunity } from "./community.ts";
import { npcPageSession, type PageEdge, type PageNode, type StoredRow } from "./npc-page.ts";

const REFUSED = "flow-page.connection-incompatible";

type Node = PageNode;
type Row = StoredRow;

async function fixture(app: NestExpressApplication) {
  const { send, tenantId, serverId, compositionId, base, pageId, pageRow, rows } = await npcPageSession(
    app,
    "Connections",
  );
  const read = async () =>
    (await send("GET", `/api/tenants/authoring/components/${pageRow.id}`)).json as unknown as Row;
  const book = async () => {
    const row = (await rows()).find((entry) => entry.kind === CONTENT_KIND.FLOW_BOOK);
    if (!row) throw new Error("The save created no Flow Book");
    return row;
  };

  const commands = async (list: object[]) => {
    const [page, current] = [await read(), await book()];
    return send("POST", `${base}/node-commands`, {
      requestId: crypto.randomUUID(),
      pageId,
      expectedPageRevision: page.lockVersion,
      expectedBookRevision: current.lockVersion,
      commands: list,
    });
  };
  const batch = async (list: object[]) => {
    const [page, current] = [await read(), await book()];
    return send("POST", `${base}/node-command-batches`, {
      requestId: crypto.randomUUID(),
      expectedBookRevision: current.lockVersion,
      pages: [{ pageId, expectedPageRevision: page.lockVersion, commands: list }],
    });
  };
  const pageUnit = async (edit: (body: Row["body"]) => Row["body"]) => {
    const [page, current] = [await read(), await book()];
    return send("POST", `${base}/save-unit`, {
      unit: { type: "flow-page", resourceKey: `flow-page:${pageId}` },
      expectedFlowBookLockVersion: current.lockVersion,
      updateComponents: [
        { id: page.id, expectedLockVersion: page.lockVersion, body: edit(structuredClone(page.body)) },
      ],
    });
  };

  const trigger = (await read()).body.nodes.find((node) => node.nodeType === "event.npc-right-click");
  if (!trigger) throw new Error("The NPC page has no right-click trigger");
  const reward = (id: string): Node => ({ id, nodeType: "action.quest-reward-item", config: {}, x: 0, y: 300 });
  const give = (id: string): Node => ({
    id,
    nodeType: "action.player-give-item",
    config: { label: "Give item", itemKey: "minecraft:stone", amount: 1, rewardPolicy: { mode: "always" } },
    x: 0,
    y: 600,
  });
  const run = (id: string, target: string, source = trigger.id): PageEdge => ({
    id,
    source,
    sourcePort: "out",
    target,
    targetPort: "in",
  });
  const withNode = (node: Node, edge?: PageEdge) => [
    { type: "node.create", node },
    ...(edge ? [{ type: "edge.connect", edge }] : []),
  ];
  const withNodeInBody = (body: Row["body"], node: Node, edge: PageEdge) => ({
    ...body,
    nodes: [...body.nodes, node],
    edges: [...body.edges, edge],
  });
  return {
    send,
    tenantId,
    serverId,
    compositionId,
    base,
    pageId,
    pageRow,
    read,
    commands,
    batch,
    pageUnit,
    trigger,
    reward,
    give,
    run,
    withNode,
    withNodeInBody,
  };
}

function expectRefusal(response: { status: number; json: Record<string, unknown> }, pageId: string, edgeId: string) {
  expect(response.status).toBe(422);
  expect(response.json.error).toMatchObject({
    code: REFUSED,
    pageId,
    edgeId,
    reason: { nodeId: "reward", nodeType: "action.quest-reward-item", rootKind: "npc-trigger" },
  });
  const { message } = response.json.error as { message: string };
  expect(message).toContain("action.quest-reward-item");
  expect(message).toContain("cannot run under an NPC trigger.");
}

test("A node command that connects an NPC trigger to a Quest reward is refused and writes nothing", () =>
  withCommunity(async (app) => {
    const { pageId, read, commands, trigger, reward, run, withNode } = await fixture(app);
    const before = await read();
    const refused = await commands(withNode(reward("reward"), run("edge-to-reward", "reward")));
    expectRefusal(refused, pageId, "edge-to-reward");
    expect((refused.json.error as { reason: { rootId: string } }).reason.rootId).toBe(trigger.id);
    const after = await read();
    expect(after.lockVersion).toBe(before.lockVersion);
    expect(after.body).toEqual(before.body);
  }));

test("A page that already holds the incompatible connection keeps saving unrelated edits", () =>
  withCommunity(async (app) => {
    const { pageRow, pageId, read, commands, reward, give, run, withNode } = await fixture(app);
    const old = await read();
    const body = {
      ...old.body,
      nodes: [...old.body.nodes, reward("reward")],
      edges: [...old.body.edges, run("old-edge", "reward")],
    };
    await app
      .get(DataSource)
      .query("UPDATE composition_components SET body = $1::jsonb WHERE id = $2", [JSON.stringify(body), pageRow.id]);

    const viewport = { x: 10, y: 20, zoom: 1 };
    const moved = await commands([
      { type: "page.viewport", viewport },
      { type: "node.position", nodeId: "reward", x: 40, y: 50 },
    ]);
    expect(moved.status).toBe(200);
    const saved = await read();
    expect(saved.body.viewport).toEqual(viewport);
    expect(saved.body.edges.some((edge) => edge.id === "old-edge")).toBe(true);

    expect((await commands(withNode(give("give"), run("edge-to-give", "give")))).status).toBe(200);
    const again = await commands(withNode(reward("second"), run("edge-to-second", "second")));
    expect(again.status).toBe(422);
    expect(again.json.error).toMatchObject({ code: REFUSED, pageId, edgeId: "edge-to-second" });
  }));

test("A node-command batch and the Flow Page save unit refuse the same connection", () =>
  withCommunity(async (app) => {
    const { pageId, read, batch, pageUnit, reward, run, withNode, withNodeInBody } = await fixture(app);
    const before = await read();

    const refusedBatch = await batch(withNode(reward("reward"), run("batch-edge", "reward")));
    expectRefusal(refusedBatch, pageId, "batch-edge");

    const refusedUnit = await pageUnit((body) => withNodeInBody(body, reward("reward"), run("unit-edge", "reward")));
    expectRefusal(refusedUnit, pageId, "unit-edge");

    const after = await read();
    expect(after.lockVersion).toBe(before.lockVersion);
    expect(after.body).toEqual(before.body);
  }));

test("A new Flow Page whose connection is incompatible is refused whole", () =>
  withCommunity(async (app) => {
    const { send, base, trigger, reward, run, withNodeInBody } = await fixture(app);
    const pageId = crypto.randomUUID();
    const newId = () => crypto.randomUUID();
    const content = newNpcPage({ label: "Second", key: "server:second", newId });
    const [character] = content.nodes;
    const [firstTrigger] = content.nodes.filter((node) => node.nodeType === trigger.nodeType);
    if (!character || !firstTrigger) throw new Error("The generated NPC page has no trigger");
    const body = withNodeInBody(
      { schemaVersion: 1, pageId, ...content } as never,
      reward("reward"),
      run("new-edge", "reward", firstTrigger.id),
    );
    const refused = await send("POST", `${base}/save-unit`, {
      unit: { type: "flow-page", resourceKey: `flow-page:${pageId}` },
      createComponents: [
        { kind: CONTENT_KIND.FLOW_PAGE, key: `flow-page:${pageId}`, label: "Second", body, schemaVersion: 1 },
      ],
    });
    expect(refused.status).toBe(422);
    expect(refused.json.error).toMatchObject({ code: REFUSED, pageId, edgeId: "new-edge" });
  }));

test("A node command that connects an NPC trigger to a compatible node saves", () =>
  withCommunity(async (app) => {
    const { read, commands, give, run, withNode } = await fixture(app);
    const saved = await commands(withNode(give("give"), run("edge-to-give", "give")));
    expect(saved.status).toBe(200);
    const page = await read();
    expect(page.body.edges.some((edge) => edge.id === "edge-to-give")).toBe(true);
  }));

test("A chapter whose page holds an incompatible connection installs, and the publication review reports it", () =>
  withCommunity(async (app) => {
    const { send, tenantId, serverId, compositionId } = await fixture(app);
    const defaults = (type: string) => structuredClone(flowPageNodeSpec(type)?.defaultConfig ?? {});
    const join: Node = { id: "join", nodeType: "event.player-join", config: defaults("event.player-join"), x: 0, y: 0 };
    const move: Node = {
      id: "move",
      nodeType: "action.npc-movement",
      config: defaults("action.npc-movement"),
      x: 0,
      y: 200,
    };
    const document: PortableChapterDocument = {
      schemaVersion: 1,
      label: "Arrivals",
      pages: [
        {
          label: "Arrivals",
          nodes: [join, move],
          edges: [{ id: "edge", source: join.id, sourcePort: "out", target: move.id, targetPort: "in" }],
        },
      ],
      variables: [],
      requirements: [],
      advancedQuests: [],
    };
    const installed = await app
      .get(TenantContextService)
      .runAs(tenantId, undefined, () => app.get(ChapterInstallRepository).install(compositionId, document));
    expect(installed.pages).toHaveLength(1);

    const review = await send("GET", `/api/tenants/servers/${serverId}/publication-review`);
    expect(review.status).toBe(200);
    const diagnostics = review.json.diagnostics as Array<{ code: string }>;
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toContain("flow-book.global-node-unsupported");
  }));
