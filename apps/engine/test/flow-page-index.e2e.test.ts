import { expect, test } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import type {
  FlowBookBody,
  PageNodeCommandBatchRequest,
  PageNodeCommandBatchResult,
} from "@apeyron-engineering/shared-types";
import { userProvisioningOn } from "engine/modules/identity/standalone.ts";
import { tenantProvisionerOn } from "engine/modules/tenancy/standalone.ts";
import { ownerSession, withCommunity } from "./community.ts";

type NewPage = NonNullable<PageNodeCommandBatchRequest["createPages"]>[number];
type Batch = Omit<PageNodeCommandBatchRequest, "requestId" | "expectedBookRevision" | "pages"> &
  Partial<Pick<PageNodeCommandBatchRequest, "expectedBookRevision" | "pages">>;

interface StoredBook {
  book: { lockVersion: number; body: FlowBookBody };
  page: { lockVersion: number; body: { nodes: Array<{ id: string }> } } | null;
}

async function flowWorkspace(app: NestExpressApplication) {
  const { url, headers } = await ownerSession(app);
  const post = (path: string, body: unknown, as: Record<string, string> = headers) =>
    fetch(url + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...as },
      body: JSON.stringify(body),
    });
  const created = await post("/api/tenants/servers", { name: "Flows" });
  expect(created.status).toBe(201);
  const { id: serverId } = (await created.json()) as { id: string };
  const composition = await post(`/api/tenants/authoring/servers/${serverId}/composition`, {});
  expect(composition.status).toBe(201);
  const { id: compositionId } = (await composition.json()) as { id: string };
  const base = `/api/tenants/authoring/compositions/${compositionId}`;

  const read = async (pageId?: string): Promise<StoredBook> => {
    const query = pageId ? `?pageId=${pageId}` : "";
    const response = await fetch(`${url}${base}/flow-book${query}`, { headers });
    expect(response.status).toBe(200);
    return (await response.json()) as StoredBook;
  };
  const send = (batch: unknown, as?: Record<string, string>) => post(`${base}/node-command-batches`, batch, as);
  const request = async (batch: Batch, revision?: number): Promise<PageNodeCommandBatchRequest> => ({
    requestId: crypto.randomUUID(),
    expectedBookRevision: revision ?? (await read()).book.lockVersion,
    pages: [],
    ...batch,
  });
  const save = async (batch: Batch): Promise<PageNodeCommandBatchResult> => {
    const response = await send(await request(batch));
    expect(response.status).toBe(200);
    return (await response.json()) as PageNodeCommandBatchResult;
  };
  const labels = async (chapterId: string | null) =>
    (await read()).book.body.pages.filter((page) => page.chapterId === chapterId).map((page) => page.label);

  const seeded = await send({
    requestId: crypto.randomUUID(),
    expectedBookRevision: 0,
    pages: [],
    bookCommands: [{ type: "chapter.create", temporaryId: "$chapter", label: "Story" }],
    createPages: [
      newPage("Loose one", null),
      newPage("Loose two", null),
      newPage("Opening", "$chapter"),
      newPage("Ending", "$chapter"),
    ],
  });
  expect(seeded.status).toBe(200);
  const seed = (await seeded.json()) as PageNodeCommandBatchResult;
  const chapterId = seed.createdChapters?.[0]?.chapterId;
  if (!chapterId) throw new Error("The chapter was not created");
  const pageId = (temporaryId: string) => {
    const page = seed.createdPages?.find((entry) => entry.temporaryId === temporaryId);
    if (!page) throw new Error(`Page ${temporaryId} was not created`);
    return page.pageId;
  };

  return { url, headers, post, send, request, save, read, labels, chapterId, pageId };
}

function newPage(label: string, chapterId: string | null, index?: number): NewPage {
  return { temporaryId: label, label, chapterId, ...(index === undefined ? {} : { index }), commands: [] };
}

const message = (id: string) =>
  ({
    type: "node.create",
    node: { id, nodeType: "action.message", config: { message: "Hello" }, x: 0, y: 0 },
  }) as const;

test("A new Flow page is saved at its position among the pages of its chapter", () =>
  withCommunity(async (app) => {
    const { save, labels, chapterId } = await flowWorkspace(app);
    expect(await labels(chapterId)).toEqual(["Opening", "Ending"]);

    await save({ createPages: [newPage("Top", chapterId, 0)] });
    expect(await labels(chapterId)).toEqual(["Top", "Opening", "Ending"]);

    await save({ createPages: [newPage("Middle", chapterId, 2)] });
    expect(await labels(chapterId)).toEqual(["Top", "Opening", "Middle", "Ending"]);

    await save({ createPages: [newPage("Appended", chapterId)] });
    await save({ createPages: [newPage("Past the end", chapterId, 1024)] });
    expect(await labels(chapterId)).toEqual(["Top", "Opening", "Middle", "Ending", "Appended", "Past the end"]);
    expect(await labels(null)).toEqual(["Loose one", "Loose two"]);

    await save({ createPages: [newPage("Loose middle", null, 1)] });
    expect(await labels(null)).toEqual(["Loose one", "Loose middle", "Loose two"]);
    expect(await labels(chapterId)).toHaveLength(6);

    await save({ createPages: [newPage("First", chapterId, 0), newPage("Second", chapterId, 1)] });
    expect((await labels(chapterId)).slice(0, 3)).toEqual(["First", "Second", "Top"]);
  }));

test("Creating, reordering and editing pages is one atomic save that refuses a stale revision", () =>
  withCommunity(async (app) => {
    const { send, request, read, labels, chapterId, pageId } = await flowWorkspace(app);
    const opening = pageId("Opening");
    const before = await read(opening);
    if (!before.page) throw new Error("The page was not read");
    const batch = await request({
      bookCommands: [{ type: "page.move", pageId: pageId("Ending"), chapterId, index: 0 }],
      createPages: [newPage("Between", chapterId, 1)],
      pages: [{ pageId: opening, expectedPageRevision: before.page.lockVersion, commands: [message("hello")] }],
    });

    expect((await send(batch)).status).toBe(200);
    expect(await labels(chapterId)).toEqual(["Ending", "Between", "Opening"]);
    const saved = await read(opening);
    expect(saved.page?.body.nodes.map((node) => node.id)).toEqual(["hello"]);

    const staleBook = await send({ ...batch, requestId: crypto.randomUUID() });
    expect(staleBook.status).toBe(409);
    const stalePage = await send({
      ...(await request({ createPages: [newPage("Refused", chapterId, 0)] })),
      pages: [{ pageId: opening, expectedPageRevision: before.page.lockVersion, commands: [message("again")] }],
    });
    expect(stalePage.status).toBe(409);
    expect(await read(opening)).toEqual(saved);
  }));

test("A page index outside the integers from 0 to 1024 is refused", () =>
  withCommunity(async (app) => {
    const { send, request, read, chapterId } = await flowWorkspace(app);
    const before = await read();
    for (const index of [-1, 1025, 1.5, "1", "", true, null]) {
      const response = await send(
        await request({ createPages: [{ ...newPage("Refused", chapterId), index: index as number }] }),
      );
      expect({ index, status: response.status }).toEqual({ index, status: 400 });
    }
    expect(await read()).toEqual(before);
  }));

test("Another tenant cannot insert a page into the Book", () =>
  withCommunity(async (app) => {
    const { url, headers, send, request, read, chapterId } = await flowWorkspace(app);
    const database = app.get(DataSource);
    const intruder = { email: "intruder@example.test", password: crypto.randomUUID(), name: "Intruder" };
    const otherTenantId = await database.transaction(async (manager) => {
      const account = await userProvisioningOn(database).provisionVerified(intruder, manager);
      const tenant = await tenantProvisionerOn(database).createWithOwner(
        { name: "Other", slug: "other" },
        account.id,
        manager,
      );
      return tenant.id;
    });
    const login = await fetch(url + "/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: headers.origin },
      body: JSON.stringify({ email: intruder.email, password: intruder.password }),
    });
    expect(login.ok).toBe(true);
    const session = {
      origin: headers.origin,
      cookie: login.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; "),
    };
    const before = await read();
    const batch = await request({ createPages: [newPage("Intrusion", chapterId, 0)] });

    expect((await send(batch, { ...session, "x-tenant-id": otherTenantId })).status).toBe(404);
    expect((await send(batch, { ...session, "x-tenant-id": headers["x-tenant-id"] })).status).toBe(403);
    expect(await read()).toEqual(before);
  }));
