import { DataSource, MigrationExecutor, type QueryRunner } from "typeorm";
import type { PostgresConnectionOptions } from "typeorm/driver/postgres/PostgresConnectionOptions.js";
import { communityMigrations } from "repo/migrations/community/index.ts";
import { communityEntities } from "./entities.ts";

const HISTORY = "community_migrations";
const schemaTables = new Set([...Object.keys(communityEntities), "server_online_days", HISTORY]);
/** Tables a later migration adds, by how many migrations have run once they exist. */
const laterTables: Record<string, number> = {
  community_reporting: 2,
  store_links: 3,
  store_item_versions: 4,
  store_installs: 4,
  store_refunds: 5,
};

export function communityDatabase(url: string): PostgresConnectionOptions {
  return {
    type: "postgres",
    url,
    schema: "public",
    entities: Object.values(communityEntities),
    migrations: communityMigrations,
    migrationsTableName: HISTORY,
    migrationsTransactionMode: "all",
    migrationsRun: false,
    installExtensions: false,
    synchronize: false,
  };
}

async function assertSchema(runner: QueryRunner, ready: boolean): Promise<void> {
  const rows: { schema: string; name: string }[] = await runner.query(`
    SELECT n.nspname AS schema, c.relname AS name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND c.relkind IN ('r','p','v','m','f','S')
  `);
  if (rows.some((row) => row.schema !== "public")) throw new Error("Community requires a dedicated database.");
  if (!ready && rows.length === 0) return;
  const tables = new Set(rows.map((row) => row.name));
  tables.delete("community_migrations_id_seq");
  const present = Object.fromEntries(Object.keys(laterTables).map((name) => [name, tables.delete(name)]));
  if (tables.size !== schemaTables.size || [...tables].some((name) => !schemaTables.has(name))) {
    throw new Error("Expected an empty database or a Community schema.");
  }
  const history: { name: string; timestamp: string }[] = await runner.query(
    'SELECT name, "timestamp" FROM public.community_migrations ORDER BY id',
  );
  const expected = communityMigrations.map((Migration) => new Migration().name);
  const invalid = history.some(
    (row, index) => row.name !== expected[index] || String(row.timestamp) !== row.name.slice(-13),
  );
  const laterMismatch = Object.entries(laterTables).some(([name, after]) => present[name] !== history.length >= after);
  if (!history.length || laterMismatch || invalid) {
    throw new Error("Unknown Community migration history.");
  }
  if (ready && history.length !== expected.length) throw new Error("Community schema is behind the API.");
}

export function openCommunityDatabase(url: string): Promise<DataSource> {
  return new DataSource(communityDatabase(url)).initialize();
}

export async function assertCommunityHead(db: DataSource): Promise<void> {
  const runner = db.createQueryRunner();
  try {
    await assertSchema(runner, true);
  } finally {
    await runner.release();
  }
}

export async function migrateCommunity(url: string): Promise<void> {
  const db = await openCommunityDatabase(url);
  const runner = db.createQueryRunner();
  try {
    await runner.startTransaction();
    await runner.query("SELECT pg_advisory_xact_lock(hashtext('theatron:community:migrations'))");
    await runner.query("SET LOCAL search_path TO public");
    await assertSchema(runner, false);
    const executor = new MigrationExecutor(db, runner);
    executor.transaction = "all";
    await executor.executePendingMigrations();
    await assertSchema(runner, true);
    await runner.commitTransaction();
  } catch (error) {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    throw error;
  } finally {
    await runner.release();
    await db.destroy();
  }
}
