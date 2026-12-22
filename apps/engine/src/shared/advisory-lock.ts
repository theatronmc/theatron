import type { DataSource, EntityManager } from "typeorm";

/**
 * Runs `fn` while holding a session-level PostgreSQL advisory lock, or reports that another
 * session holds it. The lock lives on ONE dedicated connection for its whole life — `pg_advisory_
 * lock` is bound to the session, so acquiring and releasing through a pool could land on two
 * different sessions and never release. Reserve distinct key ranges for each feature.
 * Meant for fleet-wide jobs (one per replica); per-tenant request work uses lease rows instead,
 * which hold no connection.
 */
export async function withTryAdvisoryLock<T>(
  dataSource: DataSource,
  key: number,
  fn: () => Promise<T>,
): Promise<{ locked: true; value: T } | { locked: false }> {
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  try {
    const [{ locked }] = (await runner.query("SELECT pg_try_advisory_lock($1) AS locked", [key])) as Array<{
      locked: boolean;
    }>;
    if (!locked) return { locked: false };
    try {
      return { locked: true, value: await fn() };
    } finally {
      await runner.query("SELECT pg_advisory_unlock($1)", [key]);
    }
  } finally {
    await runner.release();
  }
}

/**
 * Takes a transaction-scoped advisory lock on a text key inside `manager`'s transaction; it is
 * released at COMMIT or ROLLBACK. The key is hashed by Postgres, so callers namespace it
 * (`product-version:<id>`, `tenant-limits:<id>`) and two features never collide by accident.
 */
export async function xactLock(manager: EntityManager, key: string): Promise<void> {
  await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
}

/**
 * Tries a transaction-scoped advisory lock on a numeric key inside `manager`'s transaction and
 * says whether it was taken; it is released at COMMIT or ROLLBACK, so there is nothing to
 * unlock and no dedicated connection. For fleet-wide jobs whose work is ONE transaction: the
 * lock and the work then share a fate. Keys follow the same fleet namespace as
 * `withTryAdvisoryLock`.
 */
export async function tryXactLock(manager: EntityManager, key: number): Promise<boolean> {
  const [{ locked }] = await manager.query<Array<{ locked: boolean }>>(
    "SELECT pg_try_advisory_xact_lock($1) AS locked",
    [key],
  );
  return locked;
}

/**
 * The per-tenant lock every count-then-insert gated by a plan limit takes (ADR-0116 §5): two
 * parallel server creates, or a member add racing a reactivation, serialize here so both cannot
 * pass the same count. Grant writes take it too, so a limit cannot change under a check.
 */
export function xactLockTenantLimits(manager: EntityManager, tenantId: string): Promise<void> {
  return xactLock(manager, `tenant-limits:${tenantId}`);
}
