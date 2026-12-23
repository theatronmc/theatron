import { expect } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { CONTENT_KIND, NPC_CHAPTER, bookWithChapterPage, newNpcPage } from "@apeyron-engineering/shared-types";
import { ownerSession } from "./community.ts";

export interface PageNode {
  id: string;
  nodeType: string;
  config: Record<string, unknown>;
  x: number;
  y: number;
}

export interface PageEdge {
  id: string;
  source: string;
  sourcePort?: string;
  target: string;
  targetPort?: string;
}

export interface StoredRow {
  id: string;
  kind: string;
  label: string;
  lockVersion: number;
  body: { pageId?: string; nodes: PageNode[]; edges: PageEdge[]; viewport: { x: number; y: number; zoom: number } };
}

/** A server with a composition, a Flow Book and one NPC page named "Prova", created through the HTTP API. */
export async function npcPageSession(app: NestExpressApplication, serverName: string) {
  const { url, headers, tenantId } = await ownerSession(app);
  const send = async (method: string, path: string, body?: object) => {
    const response = await fetch(url + path, {
      method,
      headers: { ...headers, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };
  const server = await send("POST", "/api/tenants/servers", { name: serverName });
  expect(server.status).toBe(201);
  const composition = await send("POST", `/api/tenants/authoring/servers/${String(server.json.id)}/composition`);
  expect([200, 201]).toContain(composition.status);
  const compositionId = String(composition.json.id);
  const base = `/api/tenants/authoring/compositions/${compositionId}`;
  const pageId = crypto.randomUUID();
  const label = "Prova";
  const newId = () => crypto.randomUUID();
  const created = await send("POST", `${base}/save-unit`, {
    unit: { type: "flow-book", resourceKey: "server:flow-book" },
    createComponents: [
      {
        kind: CONTENT_KIND.FLOW_BOOK,
        key: "server:flow-book",
        label: "Flow Book",
        body: bookWithChapterPage(undefined, NPC_CHAPTER, { id: pageId, label }, newId),
        schemaVersion: 1,
      },
      {
        kind: CONTENT_KIND.FLOW_PAGE,
        key: `flow-page:${pageId}`,
        label,
        body: { schemaVersion: 1, pageId, ...newNpcPage({ label, key: "server:prova", newId }) },
        schemaVersion: 1,
        authoringMetadata: { generatedName: true },
      },
    ],
  });
  if (created.status !== 200) throw new Error(`The NPC page save answered ${JSON.stringify(created.json)}`);
  const rows = async () => {
    const listed = await send("GET", `${base}/components`);
    return (Array.isArray(listed.json) ? listed.json : (listed.json.items as unknown[])) as StoredRow[];
  };
  const stored = await rows();
  const pageRow = stored.find((row) => row.kind === CONTENT_KIND.FLOW_PAGE);
  const bookRow = stored.find((row) => row.kind === CONTENT_KIND.FLOW_BOOK);
  if (!pageRow || !bookRow) throw new Error("The save created no Flow Book or Flow Page");
  const serverId = String(server.json.id);
  return { send, tenantId, serverId, compositionId, base, pageId, pageRow, bookRow, rows };
}
