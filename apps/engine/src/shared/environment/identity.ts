export function bcryptRounds(): number {
  const raw = Number(process.env.BCRYPT_ROUNDS);
  return Number.isInteger(raw) && raw >= 4 && raw <= 20 ? raw : 12;
}

export const jwtPrivateKeyFile = (): string | undefined => process.env.JWT_PRIVATE_KEY_FILE;

export function jwtKeyFiles(): { privatePath: string | undefined; publicPath: string | undefined } {
  return { privatePath: jwtPrivateKeyFile(), publicPath: process.env.JWT_PUBLIC_KEY_FILE };
}

export const authCronTimeZone = (): string => process.env.AUTH_CRON_TZ || "Europe/Rome";
