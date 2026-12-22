import { expect, test } from "bun:test";
import type {
  ItemProductCopyService,
  OfficialItemCopy,
} from "../src/AUTHORING_MODULE/services/item-product-copy.service.ts";
import { OfficialCopyInstaller } from "../src/AUTHORING_MODULE/services/official-copy-installer.ts";
import type { S3Service } from "../src/S3_MODULE/services/s3.service.ts";

/** Object storage in memory, failing an upload when told to. */
function storage(failOn?: string) {
  const objects = new Map<string, Uint8Array>();
  const s3 = {
    async uploadDependency({ buffer }: { buffer: Uint8Array }, key: string) {
      if (failOn && key.endsWith(failOn)) throw new Error("upload broke off");
      objects.set(key, buffer);
    },
    async deleteMany(keys: string[]) {
      for (const key of keys) objects.delete(key);
    },
  };
  return { objects, s3: s3 as unknown as S3Service };
}

const file = (hash: string, contentType = "image/png") => ({
  hash,
  contentType,
  sizeBytes: 3,
  bytes: async () => new Uint8Array([1, 2, 3]),
});

const copy: OfficialItemCopy = {
  versionId: crypto.randomUUID(),
  slug: "sword",
  body: {} as OfficialItemCopy["body"],
  assets: [],
  productVersionId: crypto.randomUUID(),
  sourceRef: "store-item:sword",
};

function installer(s3: S3Service, installed: OfficialItemCopy[] = [], upgraded: OfficialItemCopy[] = []) {
  const copies = {
    install: async (input: OfficialItemCopy) => (installed.push(input), { id: "definition-1" }),
    upgrade: async (input: OfficialItemCopy) => (upgraded.push(input), { id: "definition-1" }),
  };
  return new OfficialCopyInstaller(s3, copies as unknown as ItemProductCopyService);
}

test("stage hands the work each file under one private prefix, then removes every staged object", async () => {
  const { objects, s3 } = storage();
  let seen: OfficialItemCopy["assets"] = [];
  const result = await installer(s3).stage(
    "store-installs",
    [file("a".repeat(64)), file("b".repeat(64), "application/json")],
    async (assets) => {
      seen = assets;
      expect([...objects.keys()]).toEqual(assets.map((asset) => asset.sourceKey));
      return "done";
    },
  );
  expect(result).toBe("done");
  expect(
    seen.map(({ hash, filename, contentType, sizeBytes }) => ({ hash, filename, contentType, sizeBytes })),
  ).toEqual([
    { hash: "a".repeat(64), filename: "a".repeat(64) + ".png", contentType: "image/png", sizeBytes: 3 },
    { hash: "b".repeat(64), filename: "b".repeat(64) + ".json", contentType: "application/json", sizeBytes: 3 },
  ]);
  const [prefix] = seen.map((asset) => asset.sourceKey.slice(0, asset.sourceKey.lastIndexOf("/") + 1));
  expect(prefix).toMatch(/^store-installs\/[0-9a-f-]{36}\/$/);
  expect(seen.every((asset) => asset.sourceKey === prefix + asset.hash)).toBe(true);
  expect(objects.size).toBe(0);
});

test("a failed work or a broken upload leaves nothing staged", async () => {
  const failing = storage();
  await expect(
    installer(failing.s3).stage("acquisitions", [file("a".repeat(64))], async () => {
      throw new Error("refused");
    }),
  ).rejects.toThrow("refused");
  expect(failing.objects.size).toBe(0);

  const broken = storage("b".repeat(64));
  let worked = false;
  await expect(
    installer(broken.s3).stage("acquisitions", [file("a".repeat(64)), file("b".repeat(64))], async () => {
      worked = true;
    }),
  ).rejects.toThrow("upload broke off");
  expect(worked).toBe(false);
  expect(broken.objects.size).toBe(0);
});

test("installPinned pins first and copies only a pinned version", async () => {
  const { s3 } = storage();
  const installed: OfficialItemCopy[] = [];
  const order: string[] = [];
  const pinned = await installer(s3, installed).installPinned(
    copy,
    async () => (order.push(installed.length ? "pinned after the copy" : "pinned before the copy"), true),
  );
  expect(pinned).toEqual({ id: "definition-1" } as never);
  expect(installed).toEqual([copy]);
  expect(order).toEqual(["pinned before the copy"]);

  const refused = await installer(s3, installed).installPinned(copy, async () => false);
  expect(refused).toBeNull();
  expect(installed).toHaveLength(1);
});

test("upgradePinned pins the new version first and moves the copy only once it is pinned", async () => {
  const { s3 } = storage();
  const upgraded: OfficialItemCopy[] = [];
  const order: string[] = [];
  const previous = async () => null;
  const moved = await installer(s3, [], upgraded).upgradePinned(
    copy,
    previous,
    async () => (order.push(upgraded.length ? "after" : "before"), true),
  );
  expect(moved).toEqual({ id: "definition-1" } as never);
  expect(upgraded).toEqual([copy]);
  expect(order).toEqual(["before"]);

  expect(await installer(s3, [], upgraded).upgradePinned(copy, previous, async () => false)).toBeNull();
  expect(upgraded).toHaveLength(1);
});
