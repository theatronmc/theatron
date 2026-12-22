import { expect, test } from "bun:test";
import { DataSource } from "typeorm";
import { ownerSession, withCommunity } from "./community.ts";

test("Deleting a server is one guarded write: a second or concurrent delete answers 404", () =>
  withCommunity(async (app) => {
    const { url, headers } = await ownerSession(app);
    const database = app.get(DataSource);
    const createServer = async (name: string) => {
      const created = await fetch(url + "/api/tenants/servers", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ name }),
      });
      expect(created.status).toBe(201);
      return ((await created.json()) as { id: string }).id;
    };
    const deleteServer = (id: string) => fetch(url + "/api/tenants/servers/" + id, { method: "DELETE", headers });
    const deletedAt = async (id: string) => {
      const [row] = await database.query<Array<{ deleted_at: Date | null }>>(
        "SELECT deleted_at FROM servers WHERE id = $1",
        [id],
      );
      return row?.deleted_at ?? null;
    };

    const raced = await createServer("raced");
    const rowLock = database.createQueryRunner();
    await rowLock.connect();
    await rowLock.startTransaction();
    await rowLock.query("SELECT id FROM servers WHERE id = $1 FOR UPDATE", [raced]);
    const racing = Promise.all([deleteServer(raced), deleteServer(raced)]);
    await bothDeletesWaitOn(database);
    await rowLock.commitTransaction();
    await rowLock.release();
    const answers = await racing;
    expect(answers.map((answer) => answer.status).sort((a, b) => a - b)).toEqual([200, 404]);
    const firstDeletion = await deletedAt(raced);
    expect(firstDeletion).not.toBeNull();

    expect((await deleteServer(raced)).status).toBe(404);
    expect(await deletedAt(raced)).toEqual(firstDeletion);

    expect((await deleteServer(crypto.randomUUID())).status).toBe(404);

    const foreign = await createServer("foreign");
    const [other] = await database.query<Array<{ id: string }>>(
      "INSERT INTO tenants (name, slug) VALUES ('Other', 'other') RETURNING id",
    );
    if (!other) throw new Error("The second workspace was not created");
    await database.query("UPDATE servers SET tenant_id = $1 WHERE id = $2", [other.id, foreign]);
    expect((await deleteServer(foreign)).status).toBe(404);
    expect(await deletedAt(foreign)).toBeNull();
  }));

async function bothDeletesWaitOn(database: DataSource) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const [row] = await database.query<Array<{ waiting: number }>>(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'UPDATE%'`,
    );
    if (row?.waiting === 2) return;
    await Bun.sleep(25);
  }
  throw new Error("The two deletes never reached the locked row");
}
