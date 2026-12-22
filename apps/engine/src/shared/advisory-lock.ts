import type { DataSource, EntityManager } from "typeorm";

/**
 * Runs `fn` while holding a session-level PostgreSQL advisory lock, or reports that another
 * session holds it. The lock lives on one dedicated connection: `pg_advisory_lock` is bound to
 * the session, so acquiring and releasing through a pool could land on two different sessions.
 *
 * @public
 */
export async function withTryAdvisoryLock<T>(
  dataSource: DataSource,
  key: number,
  fn: () => Promise<T>,
): Promise<{ locked: true; value: T } | { locked: false }> {
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  try {
    const [row] = (await runner.query("SELECT pg_try_advisory_lock($1) AS locked", [key])) as Array<{
      locked: boolean;
    }>;
    if (!row?.locked) return { locked: false };
    try {
      return { locked: true, value: await fn() };
    } finally {
      await runner.query("SELECT pg_advisory_unlock($1)", [key]);
    }
  } finally {
    await runner.release();
  }
}

export async function xactLock(manager: EntityManager, key: string): Promise<void> {
  await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
}

export function xactLockTenantLimits(manager: EntityManager, tenantId: string): Promise<void> {
  return xactLock(manager, `tenant-limits:${tenantId}`);
}
