import { expect, test } from "bun:test";
import { ownerSession, withCommunity } from "./community.ts";

test("The tenant list keeps the wire field `role` that external clients read", () =>
  withCommunity(async (app) => {
    const { url, headers, tenantId } = await ownerSession(app);
    const listed = await fetch(url + "/api/tenants", { headers });
    expect(listed.status).toBe(200);
    const { items } = (await listed.json()) as { items: Array<Record<string, unknown>> };
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: tenantId, role: "OWNER" });
    expect(items[0]).not.toHaveProperty("callerRole");
  }));
