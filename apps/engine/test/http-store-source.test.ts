import { afterAll, expect, test } from "bun:test";
import { HttpStoreSource } from "../src/STORE_MODULE/http-store-source.ts";
import { stubStoreServer, sword } from "./store-stub.ts";

const stubs: Array<{ stop(): unknown }> = [];
afterAll(() => {
  // Not awaited: a stub that never answers holds its connection open.
  for (const stub of stubs) void stub.stop();
});

function stub(reply: (request: Request) => Response | Promise<Response>) {
  const store = stubStoreServer(reply);
  stubs.push(store);
  return store;
}

const answers = (request: Request) =>
  new URL(request.url).pathname === "/v1/store/kinds"
    ? Response.json(["item", "bundle"])
    : Response.json({ items: [sword], total: 1 });

async function failureOf(call: Promise<unknown>) {
  const error = await call.then(
    () => undefined,
    (thrown: { getStatus(): number; getResponse(): unknown }) => thrown,
  );
  return error && { status: error.getStatus(), body: error.getResponse() };
}

test("it is named for the store's host", () => {
  expect(new HttpStoreSource("https://store.example.test").name).toBe("store.example.test");
});

test("it reads the shelf and the kinds with the contract version, and sends no workspace or credential", async () => {
  const store = stub(answers);
  const source = new HttpStoreSource(store.origin);

  expect(
    await source.products("workspace-1", {
      kinds: ["item", "bundle"],
      search: "sword",
      sort: "price_asc",
      currency: "EUR",
      minPrice: 100,
      currencies: ["EUR"],
      hideOwned: true,
      limit: 24,
      offset: 24,
    }),
  ).toEqual({ items: [sword], total: 1 });
  expect(await source.kinds()).toEqual(["item", "bundle"]);

  expect(store.seen.map((call) => call.path)).toEqual([
    "/v1/store/products?kinds=item%2Cbundle&search=sword&minPrice=100&currencies=EUR&sort=price_asc&currency=EUR&limit=24&offset=24",
    "/v1/store/kinds",
  ]);
  for (const call of store.seen) expect(call).toMatchObject({ contract: "1", cookie: null, tenant: null });
});

test("a store that cannot be reached is a store-level error, and the next read within the cooldown does not call it", async () => {
  const store = stub(answers);
  const origin = store.origin;
  await store.stop();
  let clock = 1_000;
  const source = new HttpStoreSource(origin, { now: () => clock });

  const first = await failureOf(source.products("workspace-1", {}));
  expect(first).toMatchObject({ status: 503, body: { code: "STORE_UNAVAILABLE" } });
  const second = await failureOf(source.kinds());
  expect(second).toEqual(first);

  // Once the cooldown passes it asks again, and recovers when the store is back.
  const back = Bun.serve({ port: Number(new URL(origin).port), hostname: "127.0.0.1", fetch: answers });
  try {
    expect(await failureOf(source.kinds())).toEqual(first);
    clock += 6_000;
    expect(await source.kinds()).toEqual(["item", "bundle"]);
  } finally {
    await back.stop(true);
  }
});

test("a store that does not answer in time is unreachable", async () => {
  const store = stub(() => new Promise<Response>(() => {}));
  const source = new HttpStoreSource(store.origin, { timeoutMs: 50 });
  expect(await failureOf(source.kinds())).toMatchObject({ status: 503, body: { code: "STORE_UNAVAILABLE" } });
});

test("a store that fails or redirects is unavailable", async () => {
  for (const reply of [
    () => new Response("down", { status: 502 }),
    () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example.test/" } }),
  ]) {
    const source = new HttpStoreSource(stub(reply).origin);
    expect(await failureOf(source.kinds())).toMatchObject({ status: 503, body: { code: "STORE_UNAVAILABLE" } });
  }
});

test("a store that does not serve this contract version, or answers off-contract, is incompatible", async () => {
  const refusal = () =>
    Response.json(
      { error: { code: "CONTRACT_VERSION_UNSUPPORTED", message: "Version 1 is retired" } },
      { status: 400 },
    );
  const planPage = () => Response.json({ items: [{ ...sword, kind: "plan" }], total: 1 });
  for (const reply of [
    refusal,
    planPage,
    () => new Response("<html>hello</html>", { headers: { "content-type": "text/html" } }),
    () => Response.json({ items: Array.from({ length: 51 }, () => sword), total: 51 }),
  ]) {
    const source = new HttpStoreSource(stub(reply).origin);
    expect(await failureOf(source.products("workspace-1", {}))).toMatchObject({
      status: 502,
      body: { code: "STORE_INCOMPATIBLE" },
    });
  }
  const unknownKind = new HttpStoreSource(stub(() => Response.json(["plan", "coupon"])).origin);
  expect(await failureOf(unknownKind.kinds())).toMatchObject({ body: { code: "STORE_INCOMPATIBLE" } });
});

test("a page with fields this version does not know is read, with them left out", async () => {
  const store = stub(() =>
    Response.json({ items: [sword], total: 1, nextCursor: "abc", store: { name: "Theatron", logo: "x" } }),
  );
  expect(await new HttpStoreSource(store.origin).products("workspace-1", {})).toEqual({
    items: [sword],
    total: 1,
    store: { name: "Theatron" },
  });
});

test("an answer past the size limit is refused", async () => {
  const store = stub(
    () =>
      new Response("[" + '"item",'.repeat(1_200_000) + '"item"]', { headers: { "content-type": "application/json" } }),
  );
  expect(await failureOf(new HttpStoreSource(store.origin).kinds())).toMatchObject({
    body: { code: "STORE_INCOMPATIBLE" },
  });
});

test("a store that rate limits says so, and that route waits the time it named without asking again", async () => {
  let limited = true;
  const store = stub((request) => {
    if (!limited) return answers(request);
    return Response.json(
      { error: { code: "RATE_LIMITED", message: "Slow down", retryAfterSeconds: 30 } },
      { status: 429, headers: { "retry-after": "30" } },
    );
  });
  let clock = 1_000;
  const source = new HttpStoreSource(store.origin, { now: () => clock });
  const first = await failureOf(source.kinds());
  expect(first).toMatchObject({ status: 429, body: { code: "RATE_LIMITED", retryAfterSeconds: 30 } });
  limited = false;
  // Within the named time it answers from the pause, without calling the store; the other route is free.
  clock += 29_000;
  expect(await failureOf(source.kinds())).toEqual(first);
  expect((await source.products("workspace-1", {})).total).toBe(1);
  expect(store.seen.map((call) => call.path)).toEqual(["/v1/store/kinds", "/v1/store/products"]);
  clock += 2_000;
  expect(await source.kinds()).toEqual(["item", "bundle"]);
});

test("a rate limit that names no time pauses nothing", async () => {
  let limited = true;
  const store = stub((request) => (limited ? new Response("slow", { status: 429 }) : answers(request)));
  const source = new HttpStoreSource(store.origin);
  expect(await failureOf(source.kinds())).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } });
  limited = false;
  expect(await source.kinds()).toEqual(["item", "bundle"]);
});

test("a store that refuses a request as malformed is a request error, not an outage, and pauses nothing", async () => {
  let bad = true;
  const store = stub((request) =>
    bad ? Response.json({ statusCode: 400, message: "Validation failed" }, { status: 400 }) : answers(request),
  );
  const source = new HttpStoreSource(store.origin);
  expect(await failureOf(source.products("workspace-1", { search: "x" }))).toMatchObject({
    status: 502,
    body: { code: "STORE_REQUEST_INVALID" },
  });
  bad = false;
  expect((await source.products("workspace-1", {})).items).toEqual([sword]);
});

test("a failure on one route does not pause the other", async () => {
  const store = stub((request) =>
    new URL(request.url).pathname === "/v1/store/kinds" ? new Response("down", { status: 500 }) : answers(request),
  );
  const source = new HttpStoreSource(store.origin);
  expect(await failureOf(source.kinds())).toMatchObject({ body: { code: "STORE_UNAVAILABLE" } });
  expect((await source.products("workspace-1", {})).total).toBe(1);
});

test("a page that names its store keeps the name", async () => {
  const store = stub(() => Response.json({ items: [sword], total: 1, store: { name: "Theatron" } }));
  expect((await new HttpStoreSource(store.origin).products("workspace-1", {})).store).toEqual({ name: "Theatron" });
});
