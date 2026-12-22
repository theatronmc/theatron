import { expect, test } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { StoreShelfQuery } from "@apeyron-engineering/store-contract";
import { DataSource } from "typeorm";
import { owner, withCommunity } from "./community.ts";
import type { StoreSource } from "../src/STORE_MODULE/ports/store-source.ts";
import { HttpStoreSource } from "../src/STORE_MODULE/http-store-source.ts";
import { stubStoreServer, sword } from "./store-stub.ts";

const panel = "https://panel.example.test";

/** A store that records what it was asked. */
function stubStore() {
  const asked: Array<{ workspaceId?: string; query?: StoreShelfQuery }> = [];
  const source: StoreSource = {
    name: "Stub store",
    async products(workspaceId, query) {
      asked.push({ workspaceId, query: { ...query } });
      return { items: [sword], total: 1 };
    },
    async kinds() {
      asked.push({});
      return ["item"];
    },
  };
  return { source, asked };
}

async function signedIn(app: NestExpressApplication) {
  const url = await app.getUrl();
  const login = await fetch(url + "/auth/login", {
    method: "POST",
    headers: { origin: panel, "content-type": "application/json" },
    body: JSON.stringify(owner),
  });
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const [{ id: tenant }] = await app.get(DataSource).query("SELECT id FROM tenants");
  const get = (path: string, headers: Record<string, string> = { "x-tenant-id": tenant }) =>
    fetch(url + "/api/tenants/store/" + path, { headers: { origin: panel, cookie, ...headers } });
  return { tenant, get };
}

test("with no store, Studio is told so and every shelf read is a 404", () =>
  withCommunity(async (app) => {
    const { get } = await signedIn(app);
    expect(await (await get("status")).json()).toEqual({ enabled: false });
    for (const path of ["products", "kinds"]) {
      const response = await get(path);
      expect([path, response.status]).toEqual([path, 404]);
      expect(await response.json()).toMatchObject({ error: { code: "STORE_OFF" } });
    }
  }));

test("a store answers for the selected workspace, with the shelf's filters parsed", () => {
  const { source, asked } = stubStore();
  return withCommunity(
    async (app) => {
      const { tenant, get } = await signedIn(app);
      expect(await (await get("status")).json()).toEqual({ enabled: true, name: "Stub store" });
      const page = await get(
        "products?kinds=item,bundle&currencies=EUR&hideOwned=true&minPrice=100&limit=24&offset=24",
      );
      expect(await page.json()).toEqual({ items: [sword], total: 1 });
      expect(await (await get("kinds")).json()).toEqual(["item"]);
      expect(asked[0]).toEqual({
        workspaceId: tenant,
        query: {
          kinds: ["item", "bundle"],
          currencies: ["EUR"],
          hideOwned: true,
          minPrice: 100,
          limit: 24,
          offset: 24,
        },
      });
    },
    undefined,
    source,
  );
});

test("a store is asked nothing for a bad query, an unknown workspace or no session", () => {
  const { source, asked } = stubStore();
  return withCommunity(
    async (app) => {
      const { get } = await signedIn(app);
      for (const query of ["kinds=plans", "limit=0", "limit=51", "sort=cheapest", "priceIds=" + "x".repeat(65)]) {
        expect([query, (await get("products?" + query)).status]).toEqual([query, 400]);
      }
      expect((await get("products", { "x-tenant-id": crypto.randomUUID() })).status).toBe(403);
      const url = await app.getUrl();
      expect((await fetch(url + "/api/tenants/store/products")).status).toBe(401);
      expect(asked).toEqual([]);
    },
    undefined,
    source,
  );
});

test("an engine bound to a remote store serves its shelf to Studio, and asks it only when the store is read", async () => {
  const store = stubStoreServer((request) => {
    const { pathname } = new URL(request.url);
    return pathname === "/v1/store/kinds" ? Response.json(["item"]) : Response.json({ items: [sword], total: 1 });
  });
  try {
    await withCommunity(
      async (app) => {
        const { get } = await signedIn(app);
        expect(store.seen).toEqual([]);
        const status = await (await get("status")).json();
        expect(status).toEqual({ enabled: true, name: `127.0.0.1:${new URL(store.origin).port}` });
        expect(store.seen).toEqual([]);
        expect(await (await get("products?kinds=item&hideOwned=true&limit=24")).json()).toEqual({
          items: [sword],
          total: 1,
        });
        expect(await (await get("kinds")).json()).toEqual(["item"]);
        expect(store.seen.map((call) => call.path)).toEqual([
          "/v1/store/products?kinds=item&limit=24",
          "/v1/store/kinds",
        ]);
        for (const call of store.seen) expect(call).toMatchObject({ contract: "1", cookie: null, tenant: null });
      },
      undefined,
      new HttpStoreSource(store.origin),
    );
  } finally {
    await store.stop();
  }
});

test("when the remote store is unreachable the shelf says so and the rest of the engine keeps working", async () => {
  const store = stubStoreServer(() => Response.json({}));
  const origin = store.origin;
  await store.stop();
  await withCommunity(
    async (app) => {
      const { get } = await signedIn(app);
      expect((await get("status")).status).toBe(200);
      for (const path of ["products", "kinds"]) {
        const response = await get(path);
        expect([path, response.status]).toEqual([path, 503]);
        expect(await response.json()).toMatchObject({ error: { code: "STORE_UNAVAILABLE" } });
      }
      const url = await app.getUrl();
      expect((await fetch(url + "/.well-known/theatron-instance")).status).not.toBe(503);
      expect((await get("status")).status).toBe(200);
    },
    undefined,
    new HttpStoreSource(origin),
  );
});
