import { expect } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import { owner, withCommunity } from "./community.ts";
import { HttpStoreClient } from "../src/STORE_MODULE/http-store-client.ts";
import { HttpStoreSource } from "../src/STORE_MODULE/http-store-source.ts";
import { S3Service } from "../src/S3_MODULE/services/s3.service.ts";
import { stubLinkStore } from "./store-stub.ts";

/** A Community engine bound to a stub store, as the store install and lifecycle tests drive it. */

const panel = "https://panel.example.test";
export type Store = ReturnType<typeof stubLinkStore>;

/** Object storage in memory: what the engine staged and copied, and what is left. */
export function memoryStorage(app: NestExpressApplication) {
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

/** The JSON a store route answered: the fields the tests read, and whatever else it carries. */
interface StoreBody {
  error?: { code?: string };
  sessionId: string;
  outcomes: unknown[];
  library: { products: Array<{ productId: string }> };
  reachable: boolean;
  link: string;
  products: Array<Record<string, unknown>>;
  [field: string]: unknown;
}

export async function session(app: NestExpressApplication, who: { email: string; password: string }, tenant?: string) {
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
  const [{ id: first }] = await app.get(DataSource).query("SELECT id FROM tenants ORDER BY created_at LIMIT 1");
  /** A call as this person, to a store path (`/installs`) or any API path (`/api/…`). */
  return async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + (path.startsWith("/api/") ? path : "/api/tenants/store" + path), {
      method,
      headers: {
        origin: panel,
        cookie,
        "x-tenant-id": tenant ?? first,
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const answer = (await response.json().catch(() => null)) as StoreBody | null;
    return { status: response.status, body: answer };
  };
}

export async function withStore(
  check: (app: NestExpressApplication, store: Store, objects: Map<string, Uint8Array>) => Promise<void>,
) {
  const store = stubLinkStore();
  try {
    await withCommunity(
      (app) => check(app, store, memoryStorage(app)),
      undefined,
      new HttpStoreSource(store.origin),
      new HttpStoreClient(store.origin),
    );
  } finally {
    await store.stop();
  }
}

export async function linked(app: NestExpressApplication, store: Store) {
  const admin = await session(app, owner);
  expect((await admin("POST", "/link")).status).toBe(201);
  expect((await admin("POST", "/link/complete", store.approve())).body).toMatchObject({ state: "linked" });
  return admin;
}
