import { afterEach, describe, expect, test } from "bun:test";
import { communityPolicySettings, communityReporting } from "engine/shared/environment/community.ts";
import { bcryptRounds, jwtKeyFiles, jwtPrivateKeyFile } from "engine/shared/environment/identity.ts";
import { missingObjectStorageSettings, objectStorageSettings } from "engine/shared/environment/object-storage.ts";
import {
  resourcePackBuildDeadlineSeconds,
  resourcePackPublicUrlBase,
  resourcePackCompilerTimeoutMs,
  resourcePackLeaseSeconds,
  resourcePackRedisConnectTimeoutMs,
  resourcePackReconcileSeconds,
  resourcePackWorkerConcurrency,
} from "engine/shared/environment/resource-pack.ts";
import { isDevelopment, isProduction, logLevel } from "engine/shared/environment/runtime.ts";

const touched = new Map<string, string | undefined>();

function set(name: string, value: string | undefined): void {
  if (!touched.has(name)) touched.set(name, process.env[name]);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

afterEach(() => {
  for (const [name, value] of touched) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  touched.clear();
});

describe("engine environment", () => {
  test("reads a variable when it is asked for, not when the module loads", () => {
    set("NODE_ENV", "production");
    expect([isProduction(), isDevelopment()]).toEqual([true, false]);
    set("NODE_ENV", "development");
    expect([isProduction(), isDevelopment()]).toEqual([false, true]);
  });

  test("an empty log level means the default", () => {
    set("LOG_LEVEL", "");
    expect(logLevel()).toBe("info");
    set("LOG_LEVEL", "debug");
    expect(logLevel()).toBe("debug");
  });

  test("bcrypt rounds fall back to 12 unless the value is an integer from 4 to 20", () => {
    set("BCRYPT_ROUNDS", "4");
    expect(bcryptRounds()).toBe(4);
    for (const bad of ["3", "21", "7.5", "many", ""]) {
      set("BCRYPT_ROUNDS", bad);
      expect(bcryptRounds()).toBe(12);
    }
    set("BCRYPT_ROUNDS", undefined);
    expect(bcryptRounds()).toBe(12);
  });

  test("object storage drops trailing slashes of the public base and treats empty as unset", () => {
    set("S3_PUBLIC_URL_BASE", "https://cdn.example.test/files//");
    set("S3_ENDPOINT", "");
    set("S3_DEFAULT_ACL", "");
    set("S3_FORCE_PATH_STYLE", "true");
    expect(objectStorageSettings()).toMatchObject({
      publicUrlBase: "https://cdn.example.test/files",
      endpoint: undefined,
      defaultAcl: undefined,
      forcePathStyle: true,
    });
    set("S3_PUBLIC_URL_BASE", undefined);
    expect(objectStorageSettings().publicUrlBase).toBe("");
  });

  test("names the object storage variables a public upload is missing", () => {
    set("S3_BUCKET", "bucket");
    set("S3_REGION", "");
    set("S3_PUBLIC_URL_BASE", undefined);
    expect(missingObjectStorageSettings()).toEqual(["S3_REGION", "S3_PUBLIC_URL_BASE"]);
  });

  test("a compiler timeout that is empty means the default, and one out of range is refused", () => {
    set("RESOURCE_PACK_COMPILER_TIMEOUT_MS", "");
    expect(resourcePackCompilerTimeoutMs(90_000)).toBe(90_000);
    set("RESOURCE_PACK_COMPILER_TIMEOUT_MS", "5000");
    expect(resourcePackCompilerTimeoutMs(90_000)).toBe(5_000);
    set("RESOURCE_PACK_COMPILER_TIMEOUT_MS", "999");
    expect(() => resourcePackCompilerTimeoutMs(90_000)).toThrow(
      "RESOURCE_PACK_COMPILER_TIMEOUT_MS must be between 1000 and 600000",
    );
  });

  test("a setting where empty is a value, not the default, is refused when empty", () => {
    set("RESOURCE_PACK_RECONCILE_SECONDS", undefined);
    expect(resourcePackReconcileSeconds()).toBe(60);
    set("RESOURCE_PACK_RECONCILE_SECONDS", "");
    expect(() => resourcePackReconcileSeconds()).toThrow("RESOURCE_PACK_RECONCILE_SECONDS must be between 15 and 900");
  });

  test("the build deadline defaults below the lease and must stay below it", () => {
    set("RESOURCE_PACK_RUNNING_LEASE_SECONDS", undefined);
    set("RESOURCE_PACK_BUILD_DEADLINE_SECONDS", undefined);
    expect(resourcePackLeaseSeconds()).toBe(900);
    expect(resourcePackBuildDeadlineSeconds(900)).toBe(840);
    expect(resourcePackBuildDeadlineSeconds(60)).toBe(30);
    set("RESOURCE_PACK_BUILD_DEADLINE_SECONDS", "900");
    expect(() => resourcePackBuildDeadlineSeconds(900)).toThrow("below RESOURCE_PACK_RUNNING_LEASE_SECONDS");
    set("RESOURCE_PACK_BUILD_DEADLINE_SECONDS", "899");
    expect(resourcePackBuildDeadlineSeconds(900)).toBe(899);
  });

  test("the worker concurrency is unset until it is given, then must be from 1 to 32", () => {
    set("RESOURCE_PACK_WORKER_CONCURRENCY", "");
    expect(resourcePackWorkerConcurrency()).toBeUndefined();
    set("RESOURCE_PACK_WORKER_CONCURRENCY", "4");
    expect(resourcePackWorkerConcurrency()).toBe(4);
    set("RESOURCE_PACK_WORKER_CONCURRENCY", "33");
    expect(() => resourcePackWorkerConcurrency()).toThrow("RESOURCE_PACK_WORKER_CONCURRENCY is invalid");
  });

  test("the Redis connect timeout names its variable when it is out of range", () => {
    set("RESOURCE_PACK_REDIS_CONNECT_TIMEOUT_MS", undefined);
    expect(resourcePackRedisConnectTimeoutMs()).toBe(3_000);
    set("RESOURCE_PACK_REDIS_CONNECT_TIMEOUT_MS", "100");
    expect(() => resourcePackRedisConnectTimeoutMs()).toThrow("RESOURCE_PACK_REDIS_CONNECT_TIMEOUT_MS is invalid");
  });

  test("the private key file and the pack URL base each have one accessor", () => {
    set("JWT_PRIVATE_KEY_FILE", "/keys/jwt.key");
    set("JWT_PUBLIC_KEY_FILE", "/keys/jwt.key.pub");
    set("RESOURCE_PACK_S3_PUBLIC_URL_BASE", "https://packs.example.test/p");
    expect(jwtPrivateKeyFile()).toBe("/keys/jwt.key");
    expect(jwtKeyFiles()).toEqual({ privatePath: "/keys/jwt.key", publicPath: "/keys/jwt.key.pub" });
    expect(resourcePackPublicUrlBase()).toBe("https://packs.example.test/p");
    set("JWT_PRIVATE_KEY_FILE", undefined);
    set("RESOURCE_PACK_S3_PUBLIC_URL_BASE", undefined);
    expect(jwtPrivateKeyFile()).toBeUndefined();
    expect(resourcePackPublicUrlBase()).toBeUndefined();
  });

  test("the community settings are read when they are asked for", () => {
    set("COMMUNITY_REPORTING", "on");
    set("COMMUNITY_MAX_SERVERS", "3");
    expect(communityReporting()).toBe("on");
    expect(communityPolicySettings().COMMUNITY_MAX_SERVERS).toBe("3");
    set("COMMUNITY_MAX_SERVERS", undefined);
    expect(communityPolicySettings().COMMUNITY_MAX_SERVERS).toBeUndefined();
  });
});
