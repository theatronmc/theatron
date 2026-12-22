export const PG_UNIQUE_VIOLATION = "23505";

export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; driverError?: { code?: string } };
  return err?.code === PG_UNIQUE_VIOLATION || err?.driverError?.code === PG_UNIQUE_VIOLATION;
}
