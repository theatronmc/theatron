import { afterAll, beforeAll, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { communityEnvironment } from "engine/community/environment.ts";

let dir: string;
let base: NodeJS.ProcessEnv;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "store-address-"));
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  await writeFile(join(dir, "k.pem"), keys.privateKey.export({ format: "pem", type: "pkcs8" }));
  await writeFile(join(dir, "k.pub"), keys.publicKey.export({ format: "pem", type: "spki" }));
  base = {
    NODE_ENV: "production",
    COMMUNITY_DATABASE_URI: "postgres://127.0.0.1:5432/community",
    COMMUNITY_PANEL_ORIGIN: "https://panel.example.test",
    COMMUNITY_TRUST_DIR: join(dir, "trust"),
    JWT_PRIVATE_KEY_FILE: join(dir, "k.pem"),
    JWT_PUBLIC_KEY_FILE: join(dir, "k.pub"),
  };
});
afterAll(() => rm(dir, { recursive: true, force: true }));

test("with no store address the store stays off", () => {
  expect(communityEnvironment(base).COMMUNITY_STORE_URL).toBeUndefined();
});

test("an empty store address clears the setting", () => {
  for (const value of ["", "  "]) {
    expect(communityEnvironment({ ...base, COMMUNITY_STORE_URL: value }).COMMUNITY_STORE_URL).toBeUndefined();
  }
});

test("a store address is read as an origin", () => {
  const settings = communityEnvironment({ ...base, COMMUNITY_STORE_URL: "https://store.example.test" });
  expect(settings.COMMUNITY_STORE_URL).toBe("https://store.example.test");
});

test("a store address with a path, a bad scheme or plain HTTP in production is refused", () => {
  for (const value of [
    "https://store.example.test/api",
    "ftp://store.example.test",
    "not a url",
    "http://store.example.test",
  ]) {
    expect(() => communityEnvironment({ ...base, COMMUNITY_STORE_URL: value })).toThrow();
  }
  expect(
    communityEnvironment({ ...base, NODE_ENV: "development", COMMUNITY_STORE_URL: "http://127.0.0.1:4000" })
      .COMMUNITY_STORE_URL,
  ).toBe("http://127.0.0.1:4000");
});
