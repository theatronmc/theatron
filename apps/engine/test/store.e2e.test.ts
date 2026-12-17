import { expect, test } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { StoreProduct, StoreShelfQuery } from "@apeyron-engineering/store-contract";
import { DataSource } from "typeorm";
import { owner, withCommunity } from "./community.ts";
import type { StoreScope, StoreSource } from "../src/STORE_MODULE/ports/store-source.ts";

const panel = "https://panel.example.test";

const sword: StoreProduct = {
  id: "8f9b4e8e-36a4-4d0e-9a51-6f0c3b8e2a11",
  kind: "item",
  subkind: null,
  slug: "sword",
  title: "Sword",
  description: null,
  media: {},
  coverUrl: null,
  rank: 1,
  refundPolicy: "withdrawal",
  version: 1,
  payload: {},
  requirements: [],
  prices: [],
  owned: false,
  components: [],
  skins: null,
  item: null,
  items: null,
};

/** A store that records what it was asked. */
function stubStore() {
  const asked: Array<{ scope: StoreScope; query?: StoreShelfQuery }> = [];
  const source: StoreSource = {
    name: "Stub store",
    async products(scope, query) {
      asked.push({ scope, query: { ...query } });
      return { items: [sword], total: 1 };
    },
    async kinds(scope) {
      asked.push({ scope });
      return ["item"];
    },
    async owned(scope) {
      asked.push({ scope });
      return [{ productId: sword.id, slug: sword.slug, kind: "item", title: sword.title }];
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
  const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const [{ id: tenant }] = await app.get(DataSource).query("SELECT id FROM tenants");
  const get = (path: string, headers: Record<string, string> = { "x-tenant-id": tenant }) =>
    fetch(url + "/api/tenants/store/" + path, { headers: { origin: panel, cookie, ...headers } });
  return { tenant, get };
}

test("with no store, Studio is told so and every shelf read is a 404", () =>
  withCommunity(async app => {
    const { get } = await signedIn(app);
    expect(await (await get("status")).json()).toEqual({ enabled: false });
    for (const path of ["products", "kinds", "owned"]) {
      const response = await get(path);
      expect([path, response.status]).toEqual([path, 404]);
      expect(await response.json()).toMatchObject({ error: { code: "STORE_OFF" } });
    }
  }));

test("a store answers for the selected workspace, with the shelf's filters parsed", () => {
  const { source, asked } = stubStore();
  return withCommunity(async app => {
    const { tenant, get } = await signedIn(app);
    expect(await (await get("status")).json()).toEqual({ enabled: true, name: "Stub store" });
    const page = await get("products?kinds=item,bundle&currencies=EUR&hideOwned=true&minPrice=100&limit=24&offset=24");
    expect(await page.json()).toEqual({ items: [sword], total: 1 });
    expect(await (await get("kinds")).json()).toEqual(["item"]);
    expect((await (await get("owned")).json())[0]).toMatchObject({ slug: "sword" });
    const [user] = await app.get(DataSource).query("SELECT id FROM users WHERE email=$1", [owner.email]);
    expect(asked[0]).toEqual({
      scope: { workspaceId: tenant, userId: user.id },
      query: { kinds: ["item", "bundle"], currencies: ["EUR"], hideOwned: true, minPrice: 100, limit: 24, offset: 24 },
    });
    expect(asked.every(call => call.scope.workspaceId === tenant)).toBe(true);
  }, undefined, source);
});

test("a store is asked nothing for a bad query, an unknown workspace or no session", () => {
  const { source, asked } = stubStore();
  return withCommunity(async app => {
    const { get } = await signedIn(app);
    for (const query of ["kinds=plans", "limit=0", "limit=101", "sort=cheapest", "priceIds=not-a-uuid"]) {
      expect([query, (await get("products?" + query)).status]).toEqual([query, 400]);
    }
    expect((await get("products", { "x-tenant-id": crypto.randomUUID() })).status).toBe(403);
    const url = await app.getUrl();
    expect((await fetch(url + "/api/tenants/store/products")).status).toBe(401);
    expect(asked).toEqual([]);
  }, undefined, source);
});
