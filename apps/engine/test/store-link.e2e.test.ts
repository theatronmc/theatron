import { expect, test } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { StoreLinkView } from "@apeyron-engineering/store-contract";
import { DataSource } from "typeorm";
import { owner, withCommunity } from "./community.ts";
import { HttpStoreClient } from "../src/STORE_MODULE/http-store-client.ts";
import { HttpStoreSource } from "../src/STORE_MODULE/http-store-source.ts";
import { hashPassword } from "../src/IDENTITY_MODULE/security/password.util.ts";
import { stubLinkStore } from "./store-stub.ts";

const panel = "https://panel.example.test";
const member = { email: "member@example.test", password: crypto.randomUUID() };

async function session(app: NestExpressApplication, who: { email: string; password: string }) {
  const url = await app.getUrl();
  const login = await fetch(url + "/auth/login", {
    method: "POST",
    headers: { origin: panel, "content-type": "application/json" },
    body: JSON.stringify(who),
  });
  expect(login.status).toBeLessThan(300);
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const [{ id: tenant }] = await app.get(DataSource).query("SELECT id FROM tenants");
  const call = (method: string, path = "", body?: unknown) =>
    fetch(url + "/api/tenants/store/link" + path, {
      method,
      headers: {
        origin: panel,
        cookie,
        "x-tenant-id": tenant,
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const view = async (method: string, path = "", body?: unknown) => {
    const response = await call(method, path, body);
    expect([method, path, response.status]).toEqual([method, path, method === "POST" && !path ? 201 : 200]);
    return (await response.json()) as StoreLinkView;
  };
  return { tenant, call, view };
}

/** A second person in the same workspace, with the MEMBER role. */
async function addMember(app: NestExpressApplication) {
  const db = app.get(DataSource);
  const [{ id }] = await db.query(
    "INSERT INTO users (email, name, password_hash, verified) VALUES ($1, 'Member', $2, true) RETURNING id",
    [member.email, await hashPassword(member.password)],
  );
  await db.query("INSERT INTO tenant_memberships (user_id, tenant_id, role) SELECT $1, id, 'MEMBER' FROM tenants", [
    id,
  ]);
}

async function withLinkedStore(
  check: (app: NestExpressApplication, store: ReturnType<typeof stubLinkStore>) => Promise<void>,
) {
  const store = stubLinkStore();
  try {
    await withCommunity(
      (app) => check(app, store),
      undefined,
      new HttpStoreSource(store.origin),
      new HttpStoreClient(store.origin),
    );
  } finally {
    await store.stop();
  }
}

/** Links the workspace the way a browser does: start, approve at the store, hand the code back. */
async function link(admin: Awaited<ReturnType<typeof session>>, store: ReturnType<typeof stubLinkStore>) {
  await admin.view("POST");
  return admin.view("POST", "/complete", store.approve());
}

const exchanges = (store: ReturnType<typeof stubLinkStore>) =>
  store.seen.filter((call) => call.path === "/v1/store/links/exchange");

test("an administrator links, the store sees only Studio's origin and a challenge, and the credential stays sealed in the engine", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    expect(await admin.view("GET")).toEqual({ state: "unlinked" });

    const pending = await admin.view("POST");
    expect(pending).toMatchObject({
      state: "pending",
      approveUrl: expect.stringMatching(/^https:\/\/store\.example\.test\/connect\?link=/),
    });
    const started = store.latest();
    expect(started.start).toMatchObject({
      instanceOrigin: panel,
      instanceName: "Studio",
      instanceId: expect.any(String),
    });
    expect(started.start.verifierChallenge).toHaveLength(43);

    // Not approved yet: a check says only that it waits.
    expect(await admin.view("POST", "/check")).toEqual(pending);

    // Approved at the store, but the status alone never finishes the link: it waits for the code,
    // and says it was approved, so a browser that lost the code knows to start again.
    const returned = store.approve();
    expect(await admin.view("POST", "/check")).toEqual({ ...pending, approved: true });
    expect(await admin.view("GET")).toEqual(pending);
    expect(exchanges(store)).toEqual([]);

    const linked = await admin.view("POST", "/complete", returned);
    expect(linked).toEqual({
      state: "linked",
      workspace: { id: "store-ws-1", name: "Synthetic Studio" },
      linkedAt: expect.any(String),
    });
    expect(JSON.stringify(linked)).not.toContain(store.latest().token!);

    // A repeat is harmless: no second exchange.
    expect(await admin.view("POST", "/complete", returned)).toEqual(linked);
    expect(exchanges(store)).toHaveLength(1);
    expect(await admin.view("GET")).toEqual(linked);

    // The database holds neither the token nor the verifier in the clear.
    const [row] = await app.get(DataSource).query("SELECT secret::text AS secret, state FROM store_links");
    expect(row.state).toBe("linked");
    expect(row.secret).not.toContain(Buffer.from(store.latest().token!).toString("hex"));

    // Linking again needs a disconnect first.
    const again = await admin.call("POST");
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { code: "STORE_ALREADY_LINKED" } });
  }));

test("a code for a link this workspace did not start is refused, and its own link keeps waiting", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    await admin.view("POST");
    const own = store.latest().linkId;
    // Someone else starts a link naming this installation's address, gets it approved, and the
    // browser lands here with that link's code.
    const forged = await fetch(store.origin + "/v1/store/links", {
      method: "POST",
      headers: { "theatron-store-contract": "1", "content-type": "application/json" },
      body: JSON.stringify({
        instanceOrigin: panel,
        instanceId: "other",
        instanceName: "Studio",
        verifierChallenge: "B".repeat(43),
      }),
    });
    expect(forged.status).toBe(201);
    const theirs = store.approve();
    const refused = await admin.call("POST", "/complete", theirs);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "STORE_LINK_UNKNOWN" } });
    expect(exchanges(store)).toEqual([]);
    expect(await admin.view("GET")).toMatchObject({ state: "pending" });
    expect(store.links.get(own)!.state).toBe("pending");
  }));

test("a wrong code is refused by the store and leaves the link waiting for the right one", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    await admin.view("POST");
    const returned = store.approve();
    const wrong = await admin.call("POST", "/complete", { linkId: returned.linkId, code: "C".repeat(43) });
    expect(wrong.status).toBe(409);
    expect(await wrong.json()).toMatchObject({ error: { code: "LINK_CODE_MISMATCH" } });
    expect(await admin.view("GET")).toMatchObject({ state: "pending" });
    expect(await admin.view("POST", "/complete", returned)).toMatchObject({ state: "linked" });
  }));

test("a code before the store approved the link leaves it waiting", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    await admin.view("POST");
    const early = await admin.call("POST", "/complete", { linkId: store.latest().linkId, code: "C".repeat(43) });
    expect(early.status).toBe(409);
    expect(await early.json()).toMatchObject({ error: { code: "LINK_PENDING" } });
    expect(await admin.view("GET")).toMatchObject({ state: "pending" });
    expect(await admin.view("POST", "/complete", store.approve())).toMatchObject({ state: "linked" });
  }));

test("disconnect revokes the credential at the store, which then refuses it, and forgets it locally", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    await link(admin, store);
    const token = store.latest().token!;

    expect(await admin.view("DELETE")).toEqual({ revokedAtStore: true });
    const revoke = store.seen.find((call) => call.path === "/v1/store/links/revoke")!;
    expect(revoke).toMatchObject({ method: "POST", authorization: `Bearer ${token}`, contract: "1", cookie: null });
    expect(store.latest().state).toBe("revoked");
    expect(await admin.view("GET")).toEqual({ state: "unlinked" });
    expect(await app.get(DataSource).query("SELECT 1 FROM store_links")).toEqual([]);

    // The store refuses the revoked credential.
    const reuse = await fetch(store.origin + "/v1/store/links/revoke", {
      method: "POST",
      headers: { "theatron-store-contract": "1", authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ linkId: store.latest().linkId }),
    });
    expect(await reuse.json()).toMatchObject({ error: { code: "CREDENTIAL_INVALID" } });
  }));

test("with the store unreachable, disconnect still forgets the credential and says the store was not told", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    await link(admin, store);
    await store.stop();
    expect(await admin.view("DELETE")).toEqual({ revokedAtStore: false });
    expect(await admin.view("GET")).toEqual({ state: "unlinked" });
  }));

test("a declined or expired link ends unlinked and says how", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    await admin.view("POST");
    store.decline();
    expect(await admin.view("POST", "/check")).toEqual({ state: "unlinked", ended: "declined" });
    await admin.view("POST");
    store.expire();
    expect(await admin.view("POST", "/check")).toEqual({ state: "unlinked", ended: "expired" });
    expect(exchanges(store)).toEqual([]);
  }));

test("a verifier the store does not accept ends the link refused, with no credential kept", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    await admin.view("POST");
    store.latest().start.verifierChallenge = "A".repeat(43);
    expect(await admin.view("POST", "/complete", store.approve())).toEqual({ state: "unlinked", ended: "refused" });
    expect(await app.get(DataSource).query("SELECT 1 FROM store_links")).toEqual([]);
  }));

test("only an administrator links, finishes, checks or disconnects; a member reads the state", () =>
  withLinkedStore(async (app, store) => {
    await addMember(app);
    const admin = await session(app, owner);
    const reader = await session(app, member);
    const code = { linkId: "l", code: "C".repeat(43) };
    for (const [method, path, body] of [
      ["POST", "", undefined],
      ["POST", "/complete", code],
      ["POST", "/check", undefined],
      ["DELETE", "", undefined],
    ] as const) {
      expect([method, path, (await reader.call(method, path, body)).status]).toEqual([method, path, 403]);
    }
    expect(store.seen).toEqual([]);
    await link(admin, store);
    expect(await reader.view("GET")).toMatchObject({ state: "linked", workspace: { name: "Synthetic Studio" } });
    expect((await reader.call("DELETE")).status).toBe(403);
    expect(store.latest().state).toBe("exchanged");
  }));

test("a return address or any other field from the browser is refused; the store only ever gets Studio's origin", () =>
  withLinkedStore(async (app, store) => {
    const admin = await session(app, owner);
    for (const body of [{ returnUrl: "https://evil.example.test" }, { instanceOrigin: "https://evil.example.test" }]) {
      const response = await admin.call("POST", "", body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "STORE_LINK_NO_INPUT" } });
    }
    expect((await admin.call("POST", "/check", { returnUrl: "https://evil.example.test" })).status).toBe(400);
    for (const body of [
      undefined,
      { linkId: "l" },
      { linkId: "l", code: "C".repeat(43), returnUrl: "https://evil.example.test" },
    ]) {
      const response = await admin.call("POST", "/complete", body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "STORE_LINK_COMPLETION_INVALID" } });
    }
    expect(store.links.size).toBe(0);
    await admin.view("POST");
    expect([...store.links.values()].map((link) => link.start.instanceOrigin)).toEqual([panel]);
  }));

test("with no store, the link is unavailable and cannot start", () =>
  withCommunity(async (app) => {
    const admin = await session(app, owner);
    expect(await admin.view("GET")).toEqual({ state: "unavailable" });
    const start = await admin.call("POST");
    expect(start.status).toBe(409);
    expect(await start.json()).toMatchObject({ error: { code: "STORE_OFF" } });
  }));
