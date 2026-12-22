import { expect, test } from "bun:test";
import { ownerSession, withCommunity } from "./community.ts";

test("The tenant list names the caller's own role in each tenant", () =>
  withCommunity(async (app) => {
    const { url, headers, tenantId } = await ownerSession(app);
    const listed = await fetch(url + "/api/tenants", { headers });
    expect(listed.status).toBe(200);
    const { items } = (await listed.json()) as { items: Array<Record<string, unknown>> };
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: tenantId, callerRole: "OWNER" });
    expect(items[0]).not.toHaveProperty("role");
  }));
