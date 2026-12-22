import { expect } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import { owner, withCommunity } from "./community.ts";
import { HttpStoreClient, HttpStoreSource } from "engine/modules/store";
import { S3Service } from "engine/modules/s3";
import { stubLinkStore } from "./store-stub.ts";
import { present } from "engine/shared/present.ts";

export type Store = ReturnType<typeof stubLinkStore>;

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

export const panel = "https://panel.example.test";

export async function login(app: NestExpressApplication, who: { email: string; password: string }) {
  const url = await app.getUrl();
  const response = await fetch(url + "/auth/login", {
    method: "POST",
    headers: { origin: panel, "content-type": "application/json" },
    body: JSON.stringify(who),
  });
  expect(response.status).toBeLessThan(300);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return { url, cookie };
}

export async function session(app: NestExpressApplication, who: { email: string; password: string }, tenant?: string) {
  const { url, cookie } = await login(app, who);
  const [{ id: first }] = await app.get(DataSource).query("SELECT id FROM tenants ORDER BY created_at LIMIT 1");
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
    return {
      status: response.status,
      body: answer,
      get json() {
        return present(answer, "response body");
      },
    };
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
