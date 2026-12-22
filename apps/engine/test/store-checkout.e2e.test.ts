import { expect, test } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import { owner, withCommunity } from "./community.ts";
import { HttpStoreClient } from "../src/STORE_MODULE/http-store-client.ts";
import { HttpStoreSource } from "../src/STORE_MODULE/http-store-source.ts";
import { hashPassword } from "../src/IDENTITY_MODULE/security/password.util.ts";
import { ALREADY_OWNED, OFF_SALE, stubLinkStore, sword } from "./store-stub.ts";

const panel = "https://panel.example.test";
const member = { email: "member@example.test", password: crypto.randomUUID() };
const STORE = "/api/tenants/store";
const buy = { lines: [{ ref: { type: "item", id: sword.id }, quantity: 1 }] };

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
  return async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + STORE + path, {
      method,
      headers: {
        origin: panel,
        cookie,
        "x-tenant-id": tenant,
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, any> | null };
  };
}

async function withStore(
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

async function linked(app: NestExpressApplication, store: ReturnType<typeof stubLinkStore>) {
  const admin = await session(app, owner);
  expect((await admin("POST", "/link")).status).toBe(201);
  expect((await admin("POST", "/link/complete", store.approve())).body).toMatchObject({ state: "linked" });
  return admin;
}

const checkoutCalls = (store: ReturnType<typeof stubLinkStore>) =>
  store.seen.filter((call) => call.path.startsWith("/v1/store/checkout"));

test("an administrator's Buy opens a session with the credential and gets only the store's checkout page", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    const opened = await admin("POST", "/checkout", buy);
    expect(opened.status).toBe(201);
    const { id, token } = { id: store.session().id, token: store.latest().token! };
    expect(opened.body).toEqual({
      sessionId: id,
      checkoutUrl: `https://store.example.test/checkout/${id}`,
      expiresAt: expect.any(String),
    });
    expect(JSON.stringify(opened.body)).not.toContain(token);
    expect(store.session().request).toEqual(buy);
    // The store hears the credential from the engine, never a cookie or the workspace header.
    const [call] = checkoutCalls(store);
    expect(call).toMatchObject({
      method: "POST",
      authorization: `Bearer ${token}`,
      contract: "1",
      cookie: null,
      tenant: null,
    });
  }));

test("an amount, an address or any field beyond refs, prices and quantities is refused before the store hears it", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    for (const body of [
      { lines: [{ ...buy.lines[0], unitAmount: 1 }] },
      { ...buy, returnUrl: "https://evil.example.test" },
      { lines: [{ ref: { type: "plan", id: "pro" }, quantity: 1 }] },
      { lines: [] },
      undefined,
    ]) {
      const refused = await admin("POST", "/checkout", body);
      expect([body, refused.status, refused.body?.error?.code]).toEqual([body, 400, "STORE_CHECKOUT_INVALID"]);
    }
    expect(checkoutCalls(store)).toEqual([]);
  }));

test("an unlinked workspace cannot buy, and a member cannot either", () =>
  withStore(async (app, store) => {
    const admin = await session(app, owner);
    const unlinked = await admin("POST", "/checkout", buy);
    expect([unlinked.status, unlinked.body?.error?.code]).toEqual([409, "STORE_NOT_LINKED"]);
    expect((await admin("GET", "/checkout/cs_unknown")).body?.error?.code).toBe("STORE_NOT_LINKED");

    await linked(app, store);
    const [{ id }] = await app
      .get(DataSource)
      .query("INSERT INTO users (email, name, password_hash, verified) VALUES ($1, 'Member', $2, true) RETURNING id", [
        member.email,
        await hashPassword(member.password),
      ]);
    await app
      .get(DataSource)
      .query("INSERT INTO tenant_memberships (user_id, tenant_id, role) SELECT $1, id, 'MEMBER' FROM tenants", [id]);
    const someone = await session(app, member);
    expect((await someone("POST", "/checkout", buy)).status).toBe(403);
    expect((await someone("GET", "/checkout/cs_unknown")).status).toBe(403);
    expect(checkoutCalls(store)).toEqual([]);
  }));

test("the session's order passes through as the store reports it, and paid only once the store says so", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    const { body } = await admin("POST", "/checkout", buy);
    const sessionId = body!.sessionId as string;

    const pending = await admin("GET", `/checkout/${sessionId}`);
    expect(pending.status).toBe(200);
    expect(pending.body).toMatchObject({
      id: sessionId,
      sessionId,
      state: "pending",
      total: null,
      waiverVersion: null,
    });
    // What the engine does not know is not passed on.
    expect(pending.body).not.toHaveProperty("payoutReference");

    store.settle("paid");
    expect((await admin("GET", `/checkout/${sessionId}`)).body).toMatchObject({
      state: "paid",
      total: { currency: "EUR", unitAmount: 499 },
      waiverVersion: "3",
      waiverAcceptedAt: expect.any(String),
    });
    store.settle("failed");
    expect((await admin("GET", `/checkout/${sessionId}`)).body).toMatchObject({ state: "failed" });
  }));

test("the store's refusals reach Studio by code: off sale, already owned, expired, another instance's session", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    const offSale = await admin("POST", "/checkout", { lines: [{ ref: { type: "item", id: OFF_SALE }, quantity: 1 }] });
    expect([offSale.status, offSale.body?.error?.code]).toEqual([422, "PRODUCT_NOT_SELLABLE"]);
    const owned = await admin("POST", "/checkout", {
      lines: [{ ref: { type: "item", id: ALREADY_OWNED }, quantity: 1 }],
    });
    expect([owned.status, owned.body?.error?.code]).toEqual([409, "PRODUCT_ALREADY_OWNED"]);

    const { body } = await admin("POST", "/checkout", buy);
    store.settle("expired");
    const expired = await admin("GET", `/checkout/${body!.sessionId}`);
    expect([expired.status, expired.body?.error?.code]).toEqual([410, "CHECKOUT_EXPIRED"]);

    const unknown = await admin("GET", "/checkout/cs_someone_elses");
    expect([unknown.status, unknown.body?.error?.code]).toEqual([404, "ORDER_NOT_FOUND"]);
    expect((await admin("GET", "/checkout/..%2Flinks")).status).toBe(400);
  }));

test("a checkout page on another scheme or with credentials in it is not handed to the browser", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    for (const page of [
      (id: string) => `javascript:alert('${id}')`,
      (id: string) => `https://user:pw@store.example.test/checkout/${id}`,
    ]) {
      store.checkoutPageIs(page);
      const refused = await admin("POST", "/checkout", buy);
      expect([refused.status, refused.body?.error?.code]).toEqual([502, "STORE_INCOMPATIBLE"]);
    }
  }));

test("a credential the store no longer accepts is reported, not hidden", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    store.latest().state = "revoked";
    const refused = await admin("POST", "/checkout", buy);
    expect([refused.status, refused.body?.error?.code]).toEqual([409, "CREDENTIAL_INVALID"]);
  }));
