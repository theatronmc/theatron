import bcrypt from "bcryptjs";
import { bcryptRounds } from "engine/shared/environment/identity.ts";

export const BCRYPT_ROUNDS = bcryptRounds();

/** bcrypt truncates its input at 72 bytes. Password DTOs must `@MaxLength(MAX_PASSWORD_LENGTH)`. */
export const MAX_PASSWORD_LENGTH = 72;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

let dummyHash: Promise<string> | null = null;
export async function burnPasswordCompare(plain: string): Promise<false> {
  dummyHash ??= bcrypt.hash("apeyron::no-such-user", BCRYPT_ROUNDS);
  await bcrypt.compare(plain, await dummyHash);
  return false;
}
