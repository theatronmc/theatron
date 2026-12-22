import { expect, spyOn, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import { owner, withCommunity } from "./community.ts";
import { HttpStoreClient } from "../src/STORE_MODULE/http-store-client.ts";
import { HttpStoreSource } from "../src/STORE_MODULE/http-store-source.ts";
import { S3Service } from "../src/S3_MODULE/services/s3.service.ts";
import { hashPassword } from "../src/IDENTITY_MODULE/security/password.util.ts";
import { StoreInstallRepository } from "../src/community/store/store-install.repository.ts";
import { StoreInstallService } from "../src/community/store/store-install.service.ts";
import { stubItem, stubLinkStore, texture } from "./store-stub.ts";

const panel = "https://panel.example.test";
const member = { email: "member@example.test", password: crypto.randomUUID() };
const INSTALLS = "/api/tenants/store/installs";
type Store = ReturnType<typeof stubLinkStore>;

/** Object storage in memory: what the engine staged and copied, and what is left. */
function memoryStorage(app: NestExpressApplication) {
  const objects = new Map<string, Uint8Array>();
  const s3 = app.get(S3Service);
  Object.assign(s3, {
    async uploadDependency({ buffer }: { buffer: Uint8Array }, key: string) {
      objects.set(key, buffer);
    },
    async copy(from: string, to: string) {
      const bytes = objects.get(from);
      if (!bytes) throw new Error(`no object ${from}`);
      objects.set(to, bytes);
    },
    async deleteMany(keys: string[]) {
      for (const key of keys) objects.delete(key);
    },
  });
  return objects;
}

async function session(app: NestExpressApplication, who: { email: string; password: string }, tenant?: string) {
  const url = await app.getUrl();
  const login = await fetch(url + "/auth/login", {
    method: "POST",
    headers: { origin: panel, "content-type": "application/json" },
    body: JSON.stringify(who),
  });
  expect(login.status).toBeLessThan(300);
  const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const [{ id: first }] = await app.get(DataSource).query("SELECT id FROM tenants ORDER BY created_at LIMIT 1");
  return async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + "/api/tenants/store" + path, {
      method,
      headers: { origin: panel, cookie, "x-tenant-id": tenant ?? first, ...(body !== undefined && { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, any> | null };
  };
}

async function withStore(check: (app: NestExpressApplication, store: Store, objects: Map<string, Uint8Array>) => Promise<void>) {
  const store = stubLinkStore();
  try {
    await withCommunity(app => check(app, store, memoryStorage(app)), undefined, new HttpStoreSource(store.origin), new HttpStoreClient(store.origin));
  } finally {
    await store.stop();
  }
}

async function linked(app: NestExpressApplication, store: Store) {
  const admin = await session(app, owner);
  expect((await admin("POST", "/link")).status).toBe(201);
  expect((await admin("POST", "/link/complete", store.approve())).body).toMatchObject({ state: "linked" });
  return admin;
}

const db = (app: NestExpressApplication) => app.get(DataSource);
const copies = (app: NestExpressApplication) =>
  db(app).query("SELECT content_key AS key, origin_source_ref, platform_item_version_id, official_copy_lock FROM content_definitions WHERE origin_source_ref IS NOT NULL");
const receipts = (app: NestExpressApplication) => db(app).query("SELECT * FROM store_installs ORDER BY product_id");

test("a bought item installs once, verified, as an official copy with a receipt; installing again changes nothing", () =>
  withStore(async (app, store, objects) => {
    const admin = await linked(app, store);
    const sword = stubItem("sword");
    // Bought twice: on its own and in a bundle. One copy.
    const alone = store.delivery.sell(sword);
    const bundleId = crypto.randomUUID();
    store.delivery.sell(sword, { bundleId });

    const first = await admin("POST", "/installs");
    expect(first.status).toBe(200);
    expect(first.body!.outcomes).toEqual([{ productId: sword.productId, version: 1, state: "installed" }]);
    const document = JSON.parse(new TextDecoder().decode(sword.files[0]!.bytes));
    expect(await copies(app)).toEqual([{
      key: "theatron:sword",
      origin_source_ref: `store-item:${sword.productId}`,
      platform_item_version_id: document.itemVersionId,
      official_copy_lock: "locked",
    }]);
    const [tenant] = await db(app).query("SELECT id FROM tenants");
    const art = sword.files[1]!;
    expect(objects.get(`tenants/${tenant.id}/assets/${art.sha256}`)).toEqual(art.bytes);
    // Staging is cleared once the copy is made.
    expect([...objects.keys()].filter(key => key.startsWith("store-installs/"))).toEqual([]);
    const [receipt] = await receipts(app);
    const [manifest] = store.delivery.served;
    expect(receipt).toMatchObject({
      product_id: sword.productId,
      version: 1,
      state: "installed",
      order_id: alone.orderId,
      manifest_digest: manifest!.digest,
      reason: null,
      at: expect.any(Date),
    });
    expect(await db(app).query("SELECT slug, version FROM store_item_versions")).toEqual([{ slug: "sword", version: 1 }]);

    expect(store.delivery.served).toHaveLength(1);
    const downloaded = store.delivery.downloads.length;
    const again = await admin("POST", "/installs");
    expect(again.body!.outcomes).toEqual([]);
    expect(store.delivery.downloads.length).toBe(downloaded);
    expect(store.delivery.served).toHaveLength(1);
    expect((await copies(app)).length).toBe(1);
    expect(again.body!.library).toEqual({
      reachable: true,
      products: [{
        productId: sword.productId,
        state: "installed",
        installedVersion: 1,
        latestVersion: 1,
        refunded: false,
        bundleIds: [bundleId],
        at: expect.any(String),
      }],
    });
    // The credential went to the store only, never back to Studio.
    expect(JSON.stringify(again.body)).not.toContain(store.latest().token!);
  }));

test("a delivery that fails any check installs nothing and records why; a good delivery then installs", () =>
  withStore(async (app, store, objects) => {
    const admin = await linked(app, store);
    const forger = generateKeyPairSync("ed25519").privateKey;
    const cases: Array<[string, typeof store.delivery.tamper]> = [
      ["signature-invalid", { signWith: forger }],
      ["key-unknown", { keyId: "someone-elses-key" }],
      ["digest-mismatch", { afterSigning: manifest => ({ ...manifest, issuedAt: new Date(0).toISOString() }) }],
      ["malformed", { afterSigning: manifest => ({ ...manifest, signature: "short" }) }],
      ["product-mismatch", { productId: crypto.randomUUID() }],
      ["sha256-mismatch", { file: (path, bytes) => (path.startsWith("assets/") ? texture("other").subarray(0, bytes.length) : bytes) }],
      ["size-mismatch", { file: (path, bytes) => (path.startsWith("assets/") ? new Uint8Array([...bytes, 1]) : bytes) }],
      ["too-large", { entry: file => (file.path.startsWith("assets/") ? { ...file, size: 3 * 1024 * 1024 } : file) }],
      ["content-invalid", { entry: file => (file.path.startsWith("assets/") ? { ...file, path: "assets/extra.bin" } : file) }],
    ];
    for (const [reason, tamper] of cases) {
      const item = stubItem("blade");
      store.delivery.entitlements.length = 0;
      store.delivery.sell(item);
      store.delivery.tamper = tamper;
      const { body } = await admin("POST", "/installs");
      expect([reason, body!.outcomes]).toEqual([reason, [{ productId: item.productId, version: 1, state: "failed", failure: reason }]]);
      expect([reason, body!.library.products]).toEqual([reason, [expect.objectContaining({ productId: item.productId, state: "failed", failure: reason })]]);
      expect(await copies(app)).toEqual([]);
      expect([...objects.keys()]).toEqual([]);
    }
    // An item whose document is not a valid definition is refused too.
    store.delivery.tamper = {};
    store.delivery.entitlements.length = 0;
    const broken = stubItem("broken", { edit: document => void ((document.document as Record<string, unknown>).preset = "rocket") });
    store.delivery.sell(broken);
    expect((await admin("POST", "/installs")).body!.outcomes).toEqual([
      { productId: broken.productId, version: 1, state: "failed", failure: "content-invalid" },
    ]);
    expect((await receipts(app)).filter((row: { state: string }) => row.state === "failed").length).toBe(cases.length + 1);

    // The store fixed: the same version installs, and its receipt replaces the failure.
    store.delivery.entitlements.length = 0;
    const fixed = stubItem("blade");
    store.delivery.sell(fixed);
    const { body } = await admin("POST", "/installs");
    expect(body!.outcomes).toEqual([{ productId: fixed.productId, version: 1, state: "installed" }]);
    expect((await copies(app)).map((row: { key: string }) => row.key)).toEqual(["theatron:blade"]);
  }));

test("a download broken off half-way leaves nothing behind", () =>
  withStore(async (app, store, objects) => {
    const admin = await linked(app, store);
    const item = stubItem("bow");
    store.delivery.sell(item);
    store.delivery.tamper = { breakOff: item.files[1]!.path };
    const before = (await readdir(tmpdir())).filter(name => name.startsWith("theatron-store-"));
    const { body } = await admin("POST", "/installs");
    expect(body!.outcomes).toEqual([{ productId: item.productId, version: 1, state: "failed", failure: "download-failed" }]);
    expect(await copies(app)).toEqual([]);
    expect(await db(app).query("SELECT 1 FROM assets")).toEqual([]);
    expect([...objects.keys()]).toEqual([]);
    expect((await readdir(tmpdir())).filter(name => name.startsWith("theatron-store-"))).toEqual(before);

    store.delivery.tamper = {};
    expect((await admin("POST", "/installs")).body!.outcomes).toEqual([{ productId: item.productId, version: 1, state: "installed" }]);
  }));

test("a refunded purchase, or one the store does not serve this workspace, installs nothing", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    const refunded = stubItem("shield");
    store.delivery.refund(store.delivery.sell(refunded).id);
    // Listed, but the store answers it as another workspace's.
    const foreign = stubItem("helmet");
    store.delivery.foreign.add(store.delivery.sell(foreign).id);
    const { body } = await admin("POST", "/installs");
    expect(body!.outcomes).toEqual([{ productId: foreign.productId, version: 1, state: "failed", failure: "not-found" }]);
    // The refunded one is not offered at all.
    expect(body!.library.products.map((product: { productId: string }) => product.productId)).toEqual([foreign.productId]);
    expect(await copies(app)).toEqual([]);
  }));

test("only an administrator of a linked workspace installs, into that workspace only", () =>
  withStore(async (app, store) => {
    const data = db(app);
    const [{ id: other }] = await data.query("INSERT INTO tenants (name, slug) VALUES ('Other', 'other') RETURNING id");
    await data.query(
      "INSERT INTO tenant_memberships (user_id, tenant_id, role) SELECT user_id, $1, role FROM tenant_memberships LIMIT 1",
      [other],
    );
    const elsewhere = await session(app, owner, other);
    const unlinked = await elsewhere("POST", "/installs");
    expect([unlinked.status, unlinked.body?.error?.code]).toEqual([409, "STORE_NOT_LINKED"]);

    const admin = await linked(app, store);
    store.delivery.sell(stubItem("axe"));
    expect((await admin("POST", "/installs")).body!.outcomes).toMatchObject([{ state: "installed" }]);
    const [{ id: first }] = await data.query("SELECT id FROM tenants WHERE id <> $1", [other]);
    expect(await data.query("SELECT DISTINCT tenant_id FROM content_definitions WHERE origin_source_ref IS NOT NULL")).toEqual([{ tenant_id: first }]);
    expect(await data.query("SELECT DISTINCT tenant_id FROM store_installs")).toEqual([{ tenant_id: first }]);
    // The other workspace is not linked: it owns nothing and sees nothing installed.
    expect((await elsewhere("GET", "/installs")).body).toEqual({ reachable: false, products: [] });

    const [{ id }] = await data.query(
      "INSERT INTO users (email, name, password_hash, verified) VALUES ($1, 'Member', $2, true) RETURNING id",
      [member.email, await hashPassword(member.password)],
    );
    await data.query("INSERT INTO tenant_memberships (user_id, tenant_id, role) VALUES ($1, $2, 'MEMBER')", [id, first]);
    const someone = await session(app, member, first);
    expect((await someone("POST", "/installs")).status).toBe(403);
    expect((await someone("GET", "/installs")).body).toMatchObject({ products: [{ state: "installed" }] });
    expect((await admin("POST", "/installs", { productId: "x" })).body?.error?.code).toBe("STORE_INSTALL_NO_INPUT");
  }));

test("two installs of one product at once (another engine process) make one copy and one receipt", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    const sword = stubItem("sword");
    store.delivery.sell(sword);
    // Past this process's own dedupe, as two engine processes would be: only the database lock stands.
    const service = app.get(StoreInstallService);
    const syncOnce = (service as unknown as { syncOnce(tenantId: string): Promise<unknown> }).syncOnce.bind(service);
    const sync = spyOn(service, "sync").mockImplementation(tenantId => syncOnce(tenantId) as never);
    const repository = app.get(StoreInstallRepository);
    const lock = repository.withInstallLock.bind(repository);
    let inside = 0;
    let overlapped = false;
    const locked = spyOn(repository, "withInstallLock").mockImplementation((productId, work) =>
      lock(productId, async () => {
        overlapped ||= ++inside > 1;
        try {
          await new Promise(resolve => setTimeout(resolve, 50));
          return await work();
        } finally {
          inside--;
        }
      }));
    try {
      const both = await Promise.all([admin("POST", "/installs"), admin("POST", "/installs")]);
      expect(both.map(answer => answer.status)).toEqual([200, 200]);
      expect(both.map(answer => answer.body!.outcomes)).toEqual([
        [{ productId: sword.productId, version: 1, state: "installed" }],
        [{ productId: sword.productId, version: 1, state: "installed" }],
      ]);
      expect(locked).toHaveBeenCalledTimes(2);
      expect(overlapped).toBe(false);
    } finally {
      sync.mockRestore();
      locked.mockRestore();
    }
    expect(await copies(app)).toHaveLength(1);
    expect(await receipts(app)).toEqual([expect.objectContaining({ product_id: sword.productId, state: "installed" })]);
  }));

test("an install another process finished while this one downloaded keeps that receipt and copies nothing", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    const sword = stubItem("sword");
    const sold = store.delivery.sell(sword);
    const repository = app.get(StoreInstallRepository);
    const lock = repository.withInstallLock.bind(repository);
    const [tenant] = await db(app).query("SELECT id FROM tenants ORDER BY created_at LIMIT 1");
    const theirs = { digest: "e".repeat(64), definition: crypto.randomUUID() };
    const locked = spyOn(repository, "withInstallLock").mockImplementation(async (productId, work) => {
      // The other process commits its receipt just before this one takes the lock.
      await db(app).query(
        `INSERT INTO store_installs (tenant_id, product_id, version, state, entitlement_id, order_id, manifest_digest, content_definition_id)
         VALUES ($1, $2, 1, 'installed', 'other', $3, $4, $5)`,
        [tenant.id, productId, sold.orderId, theirs.digest, theirs.definition],
      );
      return lock(productId, work);
    });
    try {
      const answer = await admin("POST", "/installs");
      expect(answer.body!.outcomes).toEqual([{ productId: sword.productId, version: 1, state: "installed" }]);
    } finally {
      locked.mockRestore();
    }
    expect(await copies(app)).toEqual([]);
    expect(await receipts(app)).toEqual([
      expect.objectContaining({ state: "installed", entitlement_id: "other", manifest_digest: theirs.digest, content_definition_id: theirs.definition }),
    ]);
  }));
