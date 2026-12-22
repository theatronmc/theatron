import {
  CreateBucketCommand,
  HeadBucketCommand,
  ListBucketsCommand,
  PutBucketPolicyCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { prepareTalk } from "./dev-gesture.ts";
import { executable } from "./executable.ts";
import type { LocalServices } from "./dev-services.ts";

export const packOrigin = "http://127.0.0.1:19000";
const assets = "theatron-source";
const gestures = "theatron-gestures";
const packs = "theatron-packs";
const arn = (bucket: string) => "arn:aws:s3:::" + bucket;
const region = "us-east-1";

export function buildCompiler() {
  prepareTalk();
  execFileSync("../plugin/gradlew", ["installDist"], { cwd: "apps/resource-pack-compiler", stdio: "inherit" });
  execFileSync(
    process.execPath,
    [
      "build",
      "packages/gesture-compiler/src/worker-cli.ts",
      "--target=node",
      "--external",
      "sharp",
      "--outfile=apps/engine/dist/gesture-worker.mjs",
    ],
    { stdio: "inherit" },
  );
}

async function storageIsReady(): Promise<boolean> {
  try {
    const probe = await fetch(packOrigin + "/minio/health/ready", {
      redirect: "error",
      signal: AbortSignal.timeout(1000),
    });
    return probe.ok;
  } catch {
    return false;
  }
}

async function prepareBuckets(password: string) {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await storageIsReady()) break;
    if (attempt === 29) throw new Error("Local storage is unavailable on port 19000");
    await Bun.sleep(500);
  }
  const client = new S3Client({
    region,
    endpoint: packOrigin,
    forcePathStyle: true,
    credentials: { accessKeyId: "operator", secretAccessKey: password },
  });
  try {
    const { Buckets } = await client.send(new ListBucketsCommand({}));
    for (const Bucket of [assets, gestures, packs]) {
      if (!Buckets?.some((b) => b.Name === Bucket)) await client.send(new CreateBucketCommand({ Bucket }));
    }
    await client.send(
      new PutBucketPolicyCommand({
        Bucket: packs,
        Policy: JSON.stringify({
          Version: "2012-10-17",
          Statement: [
            {
              Effect: "Allow",
              Principal: "*",
              Action: ["s3:GetObject"],
              Resource: [arn(packs) + "/resource-packs/v1/*"],
            },
          ],
        }),
      }),
    );
  } finally {
    client.destroy();
  }
}

function key(services: LocalServices, name: string, buckets: string[], actions: string[]) {
  const file = resolve(services.state, name + ".json");
  if (!existsSync(file)) {
    const policy = {
      Version: "2012-10-17",
      Statement: [
        { Effect: "Allow", Action: ["s3:ListBucket", "s3:GetBucketLocation"], Resource: buckets.map(arn) },
        { Effect: "Allow", Action: actions, Resource: buckets.map((b) => arn(b) + "/*") },
      ],
    };
    const result = services.provision(
      "storage",
      [
        "run",
        "--rm",
        "--no-deps",
        "-T",
        "access",
        "admin",
        "accesskey",
        "create",
        "local",
        "--policy",
        "/dev/stdin",
        "--json",
      ],
      JSON.stringify(policy),
    );
    const { accessKey, secretKey } = JSON.parse(result);
    if (!accessKey || !secretKey) throw new Error("Missing storage credentials");
    writeFileSync(file, JSON.stringify({ accessKey, secretKey }), { flag: "wx", mode: 0o600 });
  }
  return JSON.parse(readFileSync(file, "utf8")) as { accessKey: string; secretKey: string };
}

function workerDatabase(services: LocalServices) {
  const password = services.secret("worker");
  services.provision(
    "database",
    ["exec", "-T", "db", "psql", "-U", "postgres", "-d", "community", "-v", "ON_ERROR_STOP=1"],
    `
    DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pack_worker') THEN
        CREATE ROLE pack_worker LOGIN PASSWORD '${password}';
      END IF;
    END $$;
    GRANT SELECT ON community_migrations TO pack_worker;
    GRANT SELECT, UPDATE ON resource_pack_builds, acquired_deployments, deployment_deliveries TO pack_worker;
    GRANT SELECT, INSERT ON resource_pack_artifacts, bedrock_pack_artifacts TO pack_worker;
  `,
  );
  const url = new URL(services.database);
  url.username = "pack_worker";
  url.password = password;
  return url.href;
}

export async function configurePacks(services: LocalServices) {
  await prepareBuckets(services.secret("storage"));
  const author = key(services, "author", [assets, gestures], ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]);
  const reader = key(services, "reader", [assets, gestures], ["s3:GetObject"]);
  const writer = key(services, "writer", [packs], ["s3:GetObject", "s3:PutObject"]);
  for (const [credentials, Bucket] of [
    [author, assets],
    [reader, gestures],
    [writer, packs],
  ] as const) {
    const client = new S3Client({
      region,
      endpoint: packOrigin,
      forcePathStyle: true,
      credentials: { accessKeyId: credentials.accessKey, secretAccessKey: credentials.secretKey },
    });
    try {
      await client.send(new HeadBucketCommand({ Bucket }));
    } catch {
      throw new Error("Check that the local storage volume and .local credentials belong to the same workspace.");
    } finally {
      client.destroy();
    }
  }
  const shared = storageEnvironment(services);
  return {
    api: { ...shared, S3_ACCESS_KEY: author.accessKey, S3_SECRET_KEY: author.secretKey },
    worker: {
      ...shared,
      NODE_ENV: "production",
      LOG_LEVEL: "warn",
      JAVA_HOME: process.env.JAVA_HOME,
      COMMUNITY_WORKER_DATABASE_URI: workerDatabase(services),
      S3_ACCESS_KEY: reader.accessKey,
      S3_SECRET_KEY: reader.secretKey,
      RESOURCE_PACK_S3_ENDPOINT: packOrigin,
      RESOURCE_PACK_S3_BUCKET: packs,
      RESOURCE_PACK_S3_REGION: region,
      RESOURCE_PACK_S3_FORCE_PATH_STYLE: "true",
      RESOURCE_PACK_S3_ACCESS_KEY: writer.accessKey,
      RESOURCE_PACK_S3_SECRET_KEY: writer.secretKey,
      RESOURCE_PACK_COMPILER_EXECUTABLE: resolve("scripts/resource-pack/managed-compiler.ts"),
      RESOURCE_PACK_CENTRAL_EXECUTABLE: resolve(
        "apps/resource-pack-compiler/build/install/theatron-resource-pack-compiler/bin/theatron-resource-pack-compiler",
      ),
      GESTURE_COMPILER_NODE: executable("node"),
      GESTURE_COMPILER_SCRIPT: resolve("apps/engine/dist/gesture-worker.mjs"),
    },
  };
}

function storageEnvironment(services: LocalServices) {
  return {
    S3_BUCKET: assets,
    S3_PRIVATE_BUCKET: gestures,
    S3_ENDPOINT: packOrigin,
    S3_REGION: region,
    S3_FORCE_PATH_STYLE: "true",
    S3_PUBLIC_URL_BASE: packOrigin + "/" + assets,
    S3_DEFAULT_ACL: "",
    RESOURCE_PACK_REDIS_URL: "redis://:" + services.secret("queue") + "@127.0.0.1:16379",
    RESOURCE_PACK_S3_PUBLIC_URL_BASE: packOrigin + "/" + packs,
  };
}

export function flowStorage(services: LocalServices) {
  const author = JSON.parse(readFileSync(resolve(services.state, "author.json"), "utf8"));
  return { ...storageEnvironment(services), S3_ACCESS_KEY: author.accessKey, S3_SECRET_KEY: author.secretKey };
}
