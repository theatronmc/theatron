/** bcrypt cost factor: `BCRYPT_ROUNDS` when it is an integer from 4 to 20, else 12. */
export function bcryptRounds(): number {
  const raw = Number(process.env.BCRYPT_ROUNDS);
  return Number.isInteger(raw) && raw >= 4 && raw <= 20 ? raw : 12;
}

/** `JWT_PRIVATE_KEY_FILE`, or `undefined` for the default path under the working directory. */
export const jwtPrivateKeyFile = (): string | undefined => process.env.JWT_PRIVATE_KEY_FILE;

/** Where the JWT key pair is read from; `undefined` means the default path under the working directory. */
export function jwtKeyFiles(): { privatePath: string | undefined; publicPath: string | undefined } {
  return { privatePath: jwtPrivateKeyFile(), publicPath: process.env.JWT_PUBLIC_KEY_FILE };
}

export const authCronTimeZone = (): string => process.env.AUTH_CRON_TZ || "Europe/Rome";
