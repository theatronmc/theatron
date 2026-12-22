import { expect, test } from "bun:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import { withCommunity, owner } from "./community.ts";
import { present } from "engine/shared/present.ts";

function refreshCookie(response: Response) {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith("refresh_token="));
  if (!cookie) throw new Error("Missing session cookie");
  return cookie.split(";")[0];
}

async function checkRotation(app: NestExpressApplication) {
  const url = await app.getUrl();
  const post = (path: string, cookie = "") =>
    fetch(url + "/auth/" + path, {
      method: "POST",
      headers: { origin: "https://panel.example.test", cookie, "content-type": "application/json" },
      body: JSON.stringify(path === "login" ? owner : {}),
    });
  const first = refreshCookie(await post("login"));
  const other = refreshCookie(await post("login"));
  const db = app.get(DataSource);
  const gate = db.createQueryRunner();
  await gate.startTransaction();
  let tabs: Response[];
  try {
    await gate.query("LOCK TABLE refresh_tokens IN SHARE MODE");
    const requests = Promise.all([post("refresh", first), post("refresh", first)]);
    const deadline = Date.now() + 5000;
    while (true) {
      const [row] = await db.query(`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock'
      `);
      if (row.waiting >= 2) break;
      if (Date.now() > deadline) throw new Error("Refresh requests did not overlap");
      await Bun.sleep(10);
    }
    await gate.commitTransaction();
    tabs = await requests;
  } finally {
    if (gate.isTransactionActive) await gate.rollbackTransaction();
    await gate.release();
  }
  expect(tabs.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 401]);
  const successor = refreshCookie(
    present(
      tabs.find((r) => r.ok),
      "successful response",
    ),
  );
  expect((await post("refresh", successor)).status).toBe(401);
  expect((await post("refresh", other)).status).toBe(200);
  const [counts] = await db.query(
    "SELECT count(*)::int AS total, count(*) FILTER (WHERE revoked_at IS NULL)::int AS live FROM refresh_tokens",
  );
  return counts;
}

test("two tabs rotating one grant cannot fork its session", async () => {
  let counts: unknown;
  await withCommunity(async (app) => {
    counts = await checkRotation(app);
  });
  expect(counts).toEqual({ total: 4, live: 1 });
});
