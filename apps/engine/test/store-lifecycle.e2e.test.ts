import { expect, spyOn, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import { S3Service } from "engine/modules/s3";
import { StoreClient, StoreDeliveryRefusal } from "engine/modules/store";
import { StoreInstallRepository } from "engine/community/store/store-install.repository.ts";
import { StoreItemVersionRepository } from "engine/community/store/store-item-version.repository.ts";
import { stubItem, type StubItem } from "./store-stub.ts";
import { linked, withStore, type Store } from "./store-engine.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

const db = (app: NestExpressApplication) => app.get(DataSource);
const copies = (app: NestExpressApplication) =>
  db(app).query(
    `SELECT id, content_key AS key, name AS label, body, platform_item_version_id, lock_version
       FROM content_definitions WHERE origin_source_ref IS NOT NULL`,
  );
const installedVersions = async (app: NestExpressApplication, productId: string) =>
  (
    await db(app).query(
      "SELECT version FROM store_installs WHERE product_id = $1 AND state = 'installed' ORDER BY version",
      [productId],
    )
  ).map((row: { version: number }) => row.version);
const document = (item: StubItem) => JSON.parse(new TextDecoder().decode(item.files[0].bytes));

type Session = Awaited<ReturnType<typeof linked>>;

async function libraryOf(admin: Session) {
  const answer = await admin("GET", "/installs");
  expect(answer.status).toBe(200);
  return answer.body as { reachable: boolean; link: string; products: Array<Record<string, unknown>> };
}

/** A sword bought and installed at version 1. */
async function installedSword(app: NestExpressApplication, store: Store) {
  const admin = await linked(app, store);
  const sword = stubItem("sword");
  const sold = store.delivery.sell(sword);
  expect((await admin("POST", "/installs")).body!.outcomes).toEqual([
    { productId: sword.productId, version: 1, state: "installed" },
  ]);
  return { admin, sword, sold };
}

test("a refund stops installs and updates; the installed copy stays, works offline, and is never rebuilt", () =>
  withStore(async (app, store) => {
    const { admin, sword, sold } = await installedSword(app, store);
    const [copy] = await copies(app);
    store.delivery.refund(sold.id);

    expect(await libraryOf(admin)).toEqual({
      reachable: true,
      link: "linked",
      products: [
        expect.objectContaining({
          productId: sword.productId,
          state: "installed",
          installedVersion: 1,
          refunded: true,
          updateAvailable: false,
        }),
      ],
    });
    // The engine keeps the refund: with the store down it still says so.
    store.outage.down = true;
    expect(await libraryOf(admin)).toEqual({
      reachable: false,
      link: "linked",
      products: [
        expect.objectContaining({
          productId: sword.productId,
          state: "installed",
          refunded: true,
          latestVersion: null,
        }),
      ],
    });
    // The copy still reads, its official badge from the engine's own record.
    const read = await admin("GET", `/api/tenants/authoring/library-definitions/${copy.id}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ officialCopy: { platformItemSlug: "sword", version: 1 } });
    store.outage.down = false;

    // A newer version is not offered, and an update is refused before anything is fetched.
    store.delivery.publish(stubItem("sword", { productId: sword.productId, version: 2, art: "sword-2" }));
    const served = store.delivery.served.length;
    const refused = await admin("POST", `/installs/${sword.productId}/update`);
    expect([refused.status, refused.body?.error?.code]).toEqual([409, "STORE_PRODUCT_REFUNDED"]);
    expect((await libraryOf(admin)).products).toEqual([
      expect.objectContaining({ refunded: true, updateAvailable: false, installedVersion: 1 }),
    ]);

    // The workspace deletes the copy: nothing brings it back from the pinned version or the copied files.
    await db(app).query("DELETE FROM item_key_reservations WHERE definition_id = $1", [copy.id]);
    await db(app).query("DELETE FROM content_definitions WHERE id = $1", [copy.id]);
    expect((await admin("POST", "/installs")).body!.outcomes).toEqual([]);
    expect(store.delivery.served).toHaveLength(served);
    expect(await copies(app)).toEqual([]);
    expect(await installedVersions(app, sword.productId)).toEqual([1]);

    // Bought again: the purchase stands, the refund is forgotten, and the newer version is offered.
    store.delivery.sell(store.delivery.entitlements[0].item);
    expect((await libraryOf(admin)).products).toEqual([
      expect.objectContaining({ refunded: false, latestVersion: 2, updateAvailable: true }),
    ]);
    expect(await db(app).query("SELECT 1 FROM store_refunds")).toEqual([]);
  }));

test("a purchase refunded before it was installed installs nothing, and is not listed", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    const shield = stubItem("shield");
    store.delivery.refund(store.delivery.sell(shield).id);
    expect((await admin("POST", "/installs")).body).toEqual({
      outcomes: [],
      library: { reachable: true, link: "linked", products: [] },
    });
    expect(store.delivery.served).toEqual([]);
    const update = await admin("POST", `/installs/${shield.productId}/update`);
    expect([update.status, update.body?.error?.code]).toEqual([409, "STORE_PRODUCT_REFUNDED"]);
    expect(await copies(app)).toEqual([]);
    expect(await db(app).query("SELECT product_id FROM store_refunds")).toEqual([{ product_id: shield.productId }]);
  }));

test("a pending withdrawal is not a refund: nothing is installed or updated until the store settles it", () =>
  withStore(async (app, store) => {
    const { admin, sword, sold } = await installedSword(app, store);
    const shield = stubItem("shield");
    store.delivery.withdraw(store.delivery.sell(shield).id);
    store.delivery.withdraw(sold.id);
    store.delivery.publish(stubItem("sword", { productId: sword.productId, version: 2, art: "sword-2" }));
    const served = store.delivery.served.length;

    // The library lists both, flagged, with no update offered; nothing is recorded as refunded.
    const sync = await admin("POST", "/installs");
    expect(sync.body!.outcomes).toEqual([]);
    expect(sync.body!.library.products).toEqual([
      expect.objectContaining({
        productId: sword.productId,
        state: "installed",
        installedVersion: 1,
        refunded: false,
        withdrawalPending: true,
        updateAvailable: false,
      }),
      expect.objectContaining({
        productId: shield.productId,
        state: "available",
        refunded: false,
        withdrawalPending: true,
      }),
    ]);
    const update = await admin("POST", `/installs/${sword.productId}/update`);
    expect([update.status, update.body?.error?.code]).toEqual([409, "STORE_PRODUCT_WITHDRAWAL_PENDING"]);
    expect(store.delivery.served).toHaveLength(served);
    expect(await installedVersions(app, sword.productId)).toEqual([1]);
    expect(await copies(app)).toHaveLength(1);
    expect(await db(app).query("SELECT 1 FROM store_refunds")).toEqual([]);

    // Settled as a refund: refunded then, the installed copy kept, the other no longer listed.
    store.delivery.refund(sold.id);
    store.delivery.refund(
      store.delivery.entitlements.find((entry) => entry.item.productId === shield.productId)!.entitlement.id,
    );
    expect((await libraryOf(admin)).products).toEqual([
      expect.objectContaining({
        productId: sword.productId,
        state: "installed",
        refunded: true,
        updateAvailable: false,
      }),
    ]);
    expect((await libraryOf(admin)).products[0]).not.toHaveProperty("withdrawalPending");
    expect(
      (await db(app).query("SELECT product_id FROM store_refunds ORDER BY product_id"))
        .map((row: { product_id: string }) => row.product_id)
        .sort(),
    ).toEqual([shield.productId, sword.productId].sort(compareCodeUnits));
  }));

test("an update is an administrator's choice, verified first; a failed one keeps the installed version", () =>
  withStore(async (app, store) => {
    const { admin, sword } = await installedSword(app, store);
    const [before] = await copies(app);
    // The workspace renamed its copy; everything else of a copy is locked.
    await db(app).query(
      `UPDATE content_definitions SET name = 'Our Sword', body = jsonb_set(body, '{presentation,name}', '"Our Sword"') WHERE id = $1`,
      [before.id],
    );

    const two = stubItem("sword", {
      productId: sword.productId,
      version: 2,
      art: "sword-2",
      edit: (item) => {
        Object.assign((item.document as { presentation: object }).presentation, {
          name: "Synthetic sword II",
          lore: ["Forged again"],
        });
      },
    });
    store.delivery.publish(two);
    // Pulled on request only: listing shows the update and installs nothing.
    expect((await libraryOf(admin)).products).toEqual([
      expect.objectContaining({ state: "installed", installedVersion: 1, latestVersion: 2, updateAvailable: true }),
    ]);
    expect((await admin("POST", "/installs")).body!.outcomes).toEqual([]);
    expect(store.delivery.served).toHaveLength(1);

    // A newer version that fails verification installs nothing; version 1 stays as it was.
    store.delivery.tamper = { signWith: generateKeyPairSync("ed25519").privateKey };
    const failed = await admin("POST", `/installs/${sword.productId}/update`);
    expect(failed.status).toBe(200);
    expect(failed.body!.outcomes).toEqual([
      { productId: sword.productId, version: 2, state: "failed", failure: "signature-invalid" },
    ]);
    expect(failed.body!.library.products).toEqual([
      expect.objectContaining({
        state: "installed",
        installedVersion: 1,
        updateAvailable: true,
        updateFailure: "signature-invalid",
      }),
    ]);
    const [kept] = await copies(app);
    expect(kept).toMatchObject({
      id: before.id,
      platform_item_version_id: before.platform_item_version_id,
      lock_version: before.lock_version,
    });

    store.delivery.tamper = {};
    const updated = await admin("POST", `/installs/${sword.productId}/update`);
    expect(updated.body!.outcomes).toEqual([{ productId: sword.productId, version: 2, state: "installed" }]);
    expect(updated.body!.library.products).toEqual([
      expect.objectContaining({ state: "installed", installedVersion: 2, latestVersion: 2, updateAvailable: false }),
    ]);
    expect(updated.body!.library.products[0]).not.toHaveProperty("updateFailure");
    const [after] = await copies(app);
    // The same copy and key, pinned to the new version, with the new texture; the workspace's name stays.
    expect(after).toMatchObject({
      id: before.id,
      key: before.key,
      label: "Our Sword",
      platform_item_version_id: document(two).itemVersionId,
    });
    expect(after.lock_version).toBe(before.lock_version + 1);
    expect(after.body.presentation).toMatchObject({ name: "Our Sword", lore: ["Forged again"] });
    expect(after.body.assets).toEqual([expect.objectContaining({ sha256: two.files[1].sha256 })]);
    expect(await installedVersions(app, sword.productId)).toEqual([1, 2]);
    const [receipt] = await db(app).query("SELECT * FROM store_installs WHERE version = 2");
    expect(receipt).toMatchObject({
      state: "installed",
      manifest_digest: store.delivery.served.at(-1)!.digest,
      reason: null,
    });

    // Up to date: asking again fetches nothing.
    const served = store.delivery.served.length;
    expect((await admin("POST", `/installs/${sword.productId}/update`)).body!.outcomes).toEqual([]);
    expect(store.delivery.served).toHaveLength(served);
    // A product the store does not list for this workspace is refused; a bad id never reaches the store.
    const unknown = await admin("POST", `/installs/${crypto.randomUUID()}/update`);
    expect([unknown.status, unknown.body?.error?.code]).toEqual([409, "STORE_PRODUCT_NOT_OWNED"]);
    const bad = await admin("POST", "/installs/not%20an%20id/update");
    expect([bad.status, bad.body?.error?.code]).toEqual([400, "STORE_PRODUCT_INVALID"]);
    expect((await admin("POST", `/installs/${sword.productId}/update`, { version: 1 })).status).toBe(400);
  }));

test("an update that renames nothing follows the new version's name; a workspace that did not touch it gets it", () =>
  withStore(async (app, store) => {
    const { admin, sword } = await installedSword(app, store);
    const two = stubItem("sword", {
      productId: sword.productId,
      version: 2,
      edit: (item) => {
        Object.assign((item.document as { presentation: object }).presentation, { name: "Synthetic sword II" });
      },
    });
    store.delivery.publish(two);
    expect((await admin("POST", `/installs/${sword.productId}/update`)).body!.outcomes).toMatchObject([
      { state: "installed" },
    ]);
    const [after] = await copies(app);
    expect(after).toMatchObject({
      label: "Synthetic sword II",
      body: { presentation: { name: "Synthetic sword II" } },
    });
  }));

const pinnedVersions = async (app: NestExpressApplication) =>
  (await db(app).query("SELECT version_id FROM store_item_versions ORDER BY version")).map(
    (row: { version_id: string }) => row.version_id,
  );

/** An editor's save of the copy, as the editor writes it: its name, and the lock version raised. */
const editorSave = (app: NestExpressApplication, id: string, name: string) =>
  db(app).query(
    `UPDATE content_definitions SET name = $2::text, body = jsonb_set(body, '{presentation,name}', to_jsonb($2::text)), lock_version = lock_version + 1
      WHERE id = $1`,
    [id, name],
  );

test("an editor's save made while an update runs is kept; saves that never stop refuse the update and keep the copy", () =>
  withStore(async (app, store) => {
    const { admin, sword } = await installedSword(app, store);
    const [before] = await copies(app);
    const lore = (version: number) => (item: { document: unknown }) => {
      Object.assign((item.document as { presentation: object }).presentation, { lore: [`Forged ${version}`] });
    };
    const two = stubItem("sword", { productId: sword.productId, version: 2, art: "sword-2", edit: lore(2) });
    store.delivery.publish(two);
    // The update reads the version the copy was pinned to between reading the copy and writing it: the editor saves then.
    const versions = app.get(StoreItemVersionRepository);
    const read = versions.pinnedVersion.bind(versions);
    let saves = 0;
    let saveEveryTime = false;
    const between = spyOn(versions, "pinnedVersion").mockImplementation(async (versionId, manager) => {
      if (saves === 0 || saveEveryTime) await editorSave(app, before.id, `Edited ${++saves}`);
      return read(versionId, manager);
    });
    try {
      const updated = await admin("POST", `/installs/${sword.productId}/update`);
      expect(updated.body!.outcomes).toEqual([{ productId: sword.productId, version: 2, state: "installed" }]);
      const [after] = await copies(app);
      // Read again and kept: the editor's name, the new version's lore; both writes counted.
      expect(after).toMatchObject({
        id: before.id,
        label: "Edited 1",
        platform_item_version_id: document(two).itemVersionId,
      });
      expect(after.body.presentation).toMatchObject({ name: "Edited 1", lore: ["Forged 2"] });
      expect(after.lock_version).toBe(before.lock_version + 2);

      store.delivery.publish(
        stubItem("sword", { productId: sword.productId, version: 3, art: "sword-3", edit: lore(3) }),
      );
      saveEveryTime = true;
      const refused = await admin("POST", `/installs/${sword.productId}/update`);
      expect(refused.body!.outcomes).toEqual([
        { productId: sword.productId, version: 3, state: "failed", failure: "copy-edited" },
      ]);
      expect(refused.body!.library.products).toEqual([
        expect.objectContaining({
          installedVersion: 2,
          latestVersion: 3,
          updateAvailable: true,
          updateFailure: "copy-edited",
        }),
      ]);
      const [kept] = await copies(app);
      // Every save stands; nothing of version 3 was written, its pin included.
      expect(kept).toMatchObject({
        label: `Edited ${saves}`,
        platform_item_version_id: document(two).itemVersionId,
        lock_version: after.lock_version + saves - 1,
      });
      expect(kept.body.presentation).toMatchObject({ lore: ["Forged 2"] });
      expect(await pinnedVersions(app)).toEqual([document(sword).itemVersionId, document(two).itemVersionId]);
      expect(await installedVersions(app, sword.productId)).toEqual([1, 2]);
    } finally {
      between.mockRestore();
    }
  }));

test("an update commits whole: one that dies before its receipt leaves the copy, its pins and its receipts as they were", () =>
  withStore(async (app, store) => {
    const { admin, sword } = await installedSword(app, store);
    const [before] = await copies(app);
    const two = stubItem("sword", { productId: sword.productId, version: 2, art: "sword-2" });
    store.delivery.publish(two);
    const receipts = app.get(StoreInstallRepository);
    const dies = spyOn(receipts, "installed").mockRejectedValueOnce(new Error("the process died"));
    try {
      const failed = await admin("POST", `/installs/${sword.productId}/update`);
      expect(failed.body!.outcomes).toEqual([
        { productId: sword.productId, version: 2, state: "failed", failure: "install-failed" },
      ]);
    } finally {
      dies.mockRestore();
    }
    const [kept] = await copies(app);
    expect(kept).toEqual(before);
    expect(await pinnedVersions(app)).toEqual([document(sword).itemVersionId]);
    expect(await installedVersions(app, sword.productId)).toEqual([1]);

    // Trying again does the whole update.
    expect((await admin("POST", `/installs/${sword.productId}/update`)).body!.outcomes).toEqual([
      { productId: sword.productId, version: 2, state: "installed" },
    ]);
    const [after] = await copies(app);
    expect(after).toMatchObject({
      id: before.id,
      platform_item_version_id: document(two).itemVersionId,
      lock_version: before.lock_version + 1,
    });
    expect(await installedVersions(app, sword.productId)).toEqual([1, 2]);
  }));

test("the install's transaction makes no object-storage call: the copy's objects are copied before it", () =>
  withStore(async (app, store, objects) => {
    const receipts = app.get(StoreInstallRepository);
    const lock = receipts.withInstallLock.bind(receipts);
    let inside = false;
    const locked = spyOn(receipts, "withInstallLock").mockImplementation((productId, work) =>
      lock(productId, async (manager) => {
        inside = true;
        try {
          return await work(manager);
        } finally {
          inside = false;
        }
      }),
    );
    const s3 = app.get(S3Service);
    const copied: boolean[] = [];
    const copy = s3.copy.bind(s3);
    const watched = spyOn(s3, "copy").mockImplementation(async (from, to) => {
      copied.push(inside);
      return copy(from, to);
    });
    try {
      const { admin, sword } = await installedSword(app, store);
      store.delivery.publish(stubItem("sword", { productId: sword.productId, version: 2, art: "sword-2" }));
      expect((await admin("POST", `/installs/${sword.productId}/update`)).body!.outcomes).toMatchObject([
        { state: "installed" },
      ]);
    } finally {
      locked.mockRestore();
      watched.mockRestore();
    }
    // The first texture, then the update's new one; never inside the transaction.
    expect(copied).toEqual([false, false]);
    expect([...objects.keys()].filter((key) => !key.startsWith("store-installs/"))).toHaveLength(2);
  }));

test("a delivery refused as refunded fails that attempt only: whether the product is refunded is the store's list to say", () =>
  withStore(async (app, store) => {
    const admin = await linked(app, store);
    const bow = stubItem("bow");
    const sold = store.delivery.sell(bow);
    // The delivery says refunded while the list still has the purchase standing.
    const client = app.get(StoreClient);
    const refused = spyOn(client, "manifest").mockRejectedValue(new StoreDeliveryRefusal("ENTITLEMENT_REFUNDED"));
    try {
      const answer = await admin("POST", "/installs");
      expect(answer.body!.outcomes).toEqual([
        { productId: bow.productId, version: 1, state: "failed", failure: "refunded" },
      ]);
      expect(answer.body!.library.products).toEqual([
        expect.objectContaining({ productId: bow.productId, state: "failed", refunded: false }),
      ]);
      expect(await db(app).query("SELECT 1 FROM store_refunds")).toEqual([]);
    } finally {
      refused.mockRestore();
    }
    // The list says it: recorded then, and the product is no longer listed.
    store.delivery.refund(sold.id);
    expect((await libraryOf(admin)).products).toEqual([]);
    expect(await db(app).query("SELECT product_id FROM store_refunds")).toEqual([{ product_id: bow.productId }]);
  }));

test("disconnecting keeps what is installed; installing and updating need the link, and relinking brings them back", () =>
  withStore(async (app, store) => {
    const { admin, sword } = await installedSword(app, store);
    expect((await admin("DELETE", "/link")).body).toEqual({ revokedAtStore: true });
    expect(store.latest().state).toBe("revoked");

    store.delivery.publish(stubItem("sword", { productId: sword.productId, version: 2, art: "sword-2" }));
    expect(await libraryOf(admin)).toEqual({
      reachable: false,
      link: "unlinked",
      products: [
        expect.objectContaining({
          productId: sword.productId,
          state: "installed",
          installedVersion: 1,
          latestVersion: null,
          updateAvailable: false,
        }),
      ],
    });
    expect(await copies(app)).toHaveLength(1);
    for (const path of ["/installs", `/installs/${sword.productId}/update`]) {
      const refused = await admin("POST", path);
      expect([path, refused.status, refused.body?.error?.code]).toEqual([path, 409, "STORE_NOT_LINKED"]);
    }

    // Linked again (a new credential, the same store workspace): the update is offered and installs.
    await linked(app, store);
    expect((await libraryOf(admin)).products).toEqual([
      expect.objectContaining({ latestVersion: 2, updateAvailable: true }),
    ]);
    expect((await admin("POST", `/installs/${sword.productId}/update`)).body!.outcomes).toEqual([
      { productId: sword.productId, version: 2, state: "installed" },
    ]);
  }));

test("linked to another store workspace, what the first one bought stays installed but is not updated", () =>
  withStore(async (app, store) => {
    const { admin, sword } = await installedSword(app, store);
    expect((await admin("DELETE", "/link")).status).toBe(200);
    // The other workspace owns something else; the store keeps the first one's purchases to it.
    const theirs = store.delivery.entitlements.splice(0);
    const bow = stubItem("bow");
    store.delivery.sell(bow);
    await linked(app, store);
    store.delivery.publish(stubItem("sword", { productId: sword.productId, version: 2 }));
    expect(theirs).toHaveLength(1);

    const library = await libraryOf(admin);
    expect(library.link).toBe("linked");
    expect(library.products).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          productId: sword.productId,
          state: "installed",
          installedVersion: 1,
          latestVersion: null,
          refunded: false,
          updateAvailable: false,
        }),
        expect.objectContaining({ productId: bow.productId, state: "available" }),
      ]),
    );
    const refused = await admin("POST", `/installs/${sword.productId}/update`);
    expect([refused.status, refused.body?.error?.code]).toEqual([409, "STORE_PRODUCT_NOT_OWNED"]);
    expect((await admin("POST", "/installs")).body!.outcomes).toEqual([
      { productId: bow.productId, version: 1, state: "installed" },
    ]);
    expect((await copies(app)).map((row: { key: string }) => row.key).sort()).toEqual([
      "theatron:bow",
      "theatron:sword",
    ]);
  }));

test("with the store unreachable, installed items keep working and the library answers from the engine's record", () =>
  withStore(async (app, store) => {
    const { admin, sword } = await installedSword(app, store);
    const [copy] = await copies(app);
    store.outage.down = true;
    expect(await libraryOf(admin)).toEqual({
      reachable: false,
      link: "linked",
      products: [
        expect.objectContaining({
          productId: sword.productId,
          state: "installed",
          installedVersion: 1,
          refunded: false,
          latestVersion: null,
        }),
      ],
    });
    for (const path of ["/installs", `/installs/${sword.productId}/update`]) {
      const answer = await admin("POST", path);
      expect([path, answer.status, answer.body?.error?.code]).toEqual([path, 503, "STORE_UNAVAILABLE"]);
    }
    // The rest of the workspace answers as before.
    expect((await admin("GET", `/api/tenants/authoring/library-definitions/${copy.id}`)).status).toBe(200);
    expect((await admin("GET", "/link")).body).toMatchObject({ state: "linked" });
    expect(await copies(app)).toEqual([copy]);

    store.outage.down = false;
    expect((await libraryOf(admin)).reachable).toBe(true);
  }));

test("a credential the store no longer accepts reads as a link to connect again; installed items stay", () =>
  withStore(async (app, store) => {
    const { admin, sword } = await installedSword(app, store);
    // The store's owner revoked the link from the store's side.
    store.latest().state = "revoked";
    expect(await libraryOf(admin)).toEqual({
      reachable: false,
      link: "refused",
      products: [expect.objectContaining({ productId: sword.productId, state: "installed" })],
    });
  }));
