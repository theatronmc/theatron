/**
 * Postgres error helpers, shared so a caught `QueryFailedError` is classified in one place.
 *
 * Several repositories still open-code `const UNIQUE_VIOLATION = "23505"` and read
 * `(e as { code? }).code`; new code should import from here instead (and those are candidates to
 * migrate). `.code` is copied onto TypeORM's `QueryFailedError` for the pg driver, while
 * `.driverError.code` is the raw pg error — checking both works regardless of the wrapper.
 */

/** The Postgres unique-violation SQLSTATE. */
export const PG_UNIQUE_VIOLATION = "23505";

export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; driverError?: { code?: string } };
  return (
    err?.code === PG_UNIQUE_VIOLATION || err?.driverError?.code === PG_UNIQUE_VIOLATION
  );
}
