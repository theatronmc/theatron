import { z } from "zod";

const required = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0);
const url = z
  .string()
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const target = new URL(value);
    return (
      !target.username &&
      !target.password &&
      !target.hash &&
      !target.search &&
      (target.protocol === "https:" ||
        (target.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)))
    );
  }, "Use HTTPS or HTTP loopback without embedded credentials, query or fragment.");

const sources = z.object({
  S3_BUCKET: required,
  S3_PUBLIC_URL_BASE: url,
  S3_PRIVATE_BUCKET: required,
  S3_REGION: required,
  S3_ENDPOINT: url,
  S3_ACCESS_KEY: required,
  S3_SECRET_KEY: required,
  S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).optional(),
  S3_DEFAULT_ACL: z.enum(["", "private"]).optional(),
  RESOURCE_PACK_S3_PUBLIC_URL_BASE: url,
  RESOURCE_PACK_REDIS_URL: z
    .string()
    .url()
    .regex(/^rediss?:\/\//),
});

export function checkSourceStorage(env: NodeJS.ProcessEnv) {
  const settings = sources.parse(env);
  if (settings.S3_BUCKET === settings.S3_PRIVATE_BUCKET) throw new Error("Use separate private source buckets.");
}

const worker = sources.extend({
  THEATRON_PROFILE: z.literal("community").optional(),
  COMMUNITY_WORKER_DATABASE_URI: z
    .string()
    .url()
    .regex(/^postgres(ql)?:\/\//),
  RESOURCE_PACK_S3_BUCKET: required,
  RESOURCE_PACK_S3_ENDPOINT: url,
  RESOURCE_PACK_S3_REGION: required,
  RESOURCE_PACK_S3_ACCESS_KEY: required,
  RESOURCE_PACK_S3_SECRET_KEY: required,
  RESOURCE_PACK_S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).optional(),
  RESOURCE_PACK_COMPILER_EXECUTABLE: required,
});

export function workerDatabaseUrl(env: NodeJS.ProcessEnv) {
  checkSourceStorage(env);
  const settings = worker.parse(env);
  if ([settings.S3_BUCKET, settings.S3_PRIVATE_BUCKET].includes(settings.RESOURCE_PACK_S3_BUCKET)) {
    throw new Error("Public packs require a dedicated bucket.");
  }
  return settings.COMMUNITY_WORKER_DATABASE_URI;
}
