import { integerSetting } from "./integer-setting.ts";

/** `RESOURCE_PACK_S3_PUBLIC_URL_BASE`: where browsers fetch the published packs, or `undefined`. */
export const resourcePackPublicUrlBase = (): string | undefined => process.env.RESOURCE_PACK_S3_PUBLIC_URL_BASE;

/** The variables of the object store that holds the published packs. A missing one is `undefined`. */
export function resourcePackStorageSettings() {
  const { env } = process;
  return {
    bucket: env.RESOURCE_PACK_S3_BUCKET,
    region: env.RESOURCE_PACK_S3_REGION,
    endpoint: env.RESOURCE_PACK_S3_ENDPOINT,
    publicBase: resourcePackPublicUrlBase(),
    accessKey: env.RESOURCE_PACK_S3_ACCESS_KEY,
    secretKey: env.RESOURCE_PACK_S3_SECRET_KEY,
    pathStyle: env.RESOURCE_PACK_S3_FORCE_PATH_STYLE === "true",
  };
}

export const resourcePackCompilerExecutable = (): string | undefined => process.env.RESOURCE_PACK_COMPILER_EXECUTABLE;

/** The variables the compiler child process is given. Nothing else of the environment reaches it. */
export function resourcePackCompilerEnvironment() {
  const { env } = process;
  return {
    PATH: env.PATH,
    JAVA_HOME: env.JAVA_HOME,
    TMPDIR: env.TMPDIR,
    GESTURE_SANDBOX_IMAGE: env.GESTURE_SANDBOX_IMAGE,
    GESTURE_COMPILER_NODE: env.GESTURE_COMPILER_NODE,
    GESTURE_COMPILER_SCRIPT: env.GESTURE_COMPILER_SCRIPT,
    RESOURCE_PACK_CENTRAL_EXECUTABLE: env.RESOURCE_PACK_CENTRAL_EXECUTABLE,
    THEATRON_VANILLA_PACKS_DIR: env.THEATRON_VANILLA_PACKS_DIR,
  };
}

/** `fallbackMs` when `RESOURCE_PACK_COMPILER_TIMEOUT_MS` is unset or empty. */
export const resourcePackCompilerTimeoutMs = (fallbackMs: number): number =>
  integerSetting("RESOURCE_PACK_COMPILER_TIMEOUT_MS", {
    fallback: fallbackMs,
    min: 1_000,
    max: 600_000,
    emptyIsUnset: true,
  });

export const resourcePackRedisUrl = (): string | undefined => process.env.RESOURCE_PACK_REDIS_URL;

export const resourcePackRedisConnectTimeoutMs = (): number =>
  integerSetting("RESOURCE_PACK_REDIS_CONNECT_TIMEOUT_MS", {
    fallback: 3_000,
    min: 500,
    max: 10_000,
    emptyIsUnset: false,
    error: "RESOURCE_PACK_REDIS_CONNECT_TIMEOUT_MS is invalid",
  });

export const resourcePackRedisEnqueueTimeoutMs = (): number =>
  integerSetting("RESOURCE_PACK_REDIS_ENQUEUE_TIMEOUT_MS", {
    fallback: 3_000,
    min: 500,
    max: 10_000,
    emptyIsUnset: false,
    error: "RESOURCE_PACK_REDIS_ENQUEUE_TIMEOUT_MS is invalid",
  });

/** `RESOURCE_PACK_WORKER_CONCURRENCY`, or `undefined` when it is unset or empty. */
export function resourcePackWorkerConcurrency(): number | undefined {
  if (!process.env.RESOURCE_PACK_WORKER_CONCURRENCY) return undefined;
  return integerSetting("RESOURCE_PACK_WORKER_CONCURRENCY", {
    fallback: 2,
    min: 1,
    max: 32,
    emptyIsUnset: false,
    error: "RESOURCE_PACK_WORKER_CONCURRENCY is invalid",
  });
}

export const resourcePackLeaseSeconds = (): number =>
  integerSetting("RESOURCE_PACK_RUNNING_LEASE_SECONDS", { fallback: 900, min: 60, max: 86_400, emptyIsUnset: false });

export const resourcePackReconcileSeconds = (): number =>
  integerSetting("RESOURCE_PACK_RECONCILE_SECONDS", { fallback: 60, min: 15, max: 900, emptyIsUnset: false });

export const resourcePackReconcileDeadlineSeconds = (): number =>
  integerSetting("RESOURCE_PACK_RECONCILE_DEADLINE_SECONDS", { fallback: 300, min: 1, max: 3_600, emptyIsUnset: true });

/**
 * How long one job may hold a worker slot, claim included. Below the running lease by default, so
 * the worker requeues its own overdue build before the reconciler reclaims the lease. A healthy
 * build takes seconds; the compiler alone is bounded far lower (RESOURCE_PACK_COMPILER_TIMEOUT_MS).
 */
export const resourcePackBuildDeadlineSeconds = (leaseSeconds: number): number =>
  integerSetting("RESOURCE_PACK_BUILD_DEADLINE_SECONDS", {
    fallback: Math.max(30, leaseSeconds - 60),
    min: 1,
    max: leaseSeconds - 1,
    emptyIsUnset: true,
    error: "RESOURCE_PACK_BUILD_DEADLINE_SECONDS must be at least 1 and below RESOURCE_PACK_RUNNING_LEASE_SECONDS",
  });

/**
 * How long a stopping worker lets its builds finish before releasing them. Keep the pod's
 * `terminationGracePeriodSeconds` above it, or the kill lands before the release.
 */
export const resourcePackShutdownGraceSeconds = (): number =>
  integerSetting("RESOURCE_PACK_SHUTDOWN_GRACE_SECONDS", { fallback: 20, min: 0, max: 600, emptyIsUnset: true });
