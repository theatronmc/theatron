import { trimTrailingSlashes } from "engine/shared/string-edges.ts";

export function objectStorageSettings() {
  const { env } = process;
  return {
    bucket: env.S3_BUCKET,
    privateBucket: env.S3_PRIVATE_BUCKET,
    region: env.S3_REGION,
    accessKey: env.S3_ACCESS_KEY,
    secretKey: env.S3_SECRET_KEY,
    endpoint: env.S3_ENDPOINT || undefined,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === "true",
    defaultAcl: env.S3_DEFAULT_ACL || undefined,
    publicUrlBase: trimTrailingSlashes(env.S3_PUBLIC_URL_BASE ?? ""),
  };
}

export function missingObjectStorageSettings(): string[] {
  return ["S3_BUCKET", "S3_REGION", "S3_PUBLIC_URL_BASE"].filter((name) => !process.env[name]);
}
