/**
 * The ONE place password hashing parameters are defined. Previously the cost factor was
 * hardcoded (and drifting) at three call sites; it now lives here and is env-overridable.
 *
 * Cost 12 matches the reference engine. Raise it as hardware improves — existing hashes
 * keep verifying (the cost is stored in the hash), only newly written ones change.
 */
import bcrypt from "bcryptjs";

/** bcrypt cost factor. Override with BCRYPT_ROUNDS (e.g. lower it in test suites). */
export const BCRYPT_ROUNDS = (() => {
  const raw = Number(process.env.BCRYPT_ROUNDS);
  return Number.isInteger(raw) && raw >= 4 && raw <= 20 ? raw : 12;
})();

/**
 * bcrypt silently TRUNCATES its input at 72 bytes: without a cap, "…72 bytes…" and
 * "…72 bytes… + anything" are the same password. Every password DTO must
 * `@MaxLength(MAX_PASSWORD_LENGTH)` so the truncation can never be reached.
 */
export const MAX_PASSWORD_LENGTH = 72;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/**
 * Equalize the cost of the "no such user" / "user has no password" login paths with the
 * real one. Skipping bcrypt when the account is absent makes the miss measurably faster
 * over the network — a remote membership oracle that undoes the deliberately silent
 * forgot-password response. Burning one compare against a fixed dummy hash removes it.
 *
 * The dummy hash is computed lazily (the first miss pays for generating it) so boot is
 * not delayed by a cost-12 hash the process may never need.
 */
let dummyHash: Promise<string> | null = null;
export async function burnPasswordCompare(plain: string): Promise<false> {
  dummyHash ??= bcrypt.hash("apeyron::no-such-user", BCRYPT_ROUNDS);
  await bcrypt.compare(plain, await dummyHash);
  return false;
}
