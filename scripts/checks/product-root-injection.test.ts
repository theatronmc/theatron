import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const target = process.env.PAPER_TARGET ?? "paper-1.21.4";
const processed = join(root, `apps/plugin/build/targets/${target}/projects/core/resources/main/config.yml`);
// The build falls back to this ignored local key, which would satisfy the no-key case.
const localKey = existsSync(join(root, "deployment-keys/product-root.pub"));
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function keyFile(contents: string) {
  const folder = mkdtempSync(join(tmpdir(), "product-root-"));
  folders.push(folder);
  const path = join(folder, "product-root.pub");
  if (contents) writeFileSync(path, contents);
  return path;
}

/** Processes only the core resources of one lane with a required key. */
function processResources(keyPath?: string) {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.DEPLOYMENT_PRODUCT_ROOT_PUBLIC_KEY_FILE;
  delete env.ORG_GRADLE_PROJECT_deploymentProductRootPublicKeyFile;
  rmSync(processed, { force: true });
  const key = keyPath ? [`-PdeploymentProductRootPublicKeyFile=${keyPath}`] : [];
  const result = Bun.spawnSync({
    cmd: [
      "./gradlew",
      "--console=plain",
      `-Ptarget=${target}`,
      "-PdeploymentTrustRequired=true",
      ...key,
      ":core:processResources",
    ],
    cwd: join(root, "apps/plugin"),
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  return { ok: result.exitCode === 0, output: `${result.stdout}\n${result.stderr}` };
}

describe("Product Root key injection", () => {
  test("the tracked plugin config carries no key", () => {
    const source = readFileSync(join(root, "apps/plugin/core/src/main/resources/config.yml"), "utf8");
    expect(source).toContain('product-root-public-key: ""');
    expect(source).not.toContain("BEGIN PUBLIC KEY");
  });

  test("a release build injects the supplied P-256 key", () => {
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const result = processResources(keyFile(pem));
    expect(result.ok, result.output).toBe(true);
    const config = readFileSync(processed, "utf8");
    for (const line of pem.trim().split("\n")) expect(config).toContain(`  ${line}`);
  }, 120_000);

  test.skipIf(localKey)(
    "a release build refuses no key",
    () => {
      const result = processResources();
      expect(result.ok).toBe(false);
      expect(result.output).toContain("public key file is required");
    },
    120_000,
  );

  test.each([
    ["a missing file", "missing", "public key file does not exist"],
    ["a key that is not P-256", "not a key\n", "must be a valid ECDSA P-256 SPKI PEM"],
  ])(
    "a release build refuses %s",
    (_, contents, message) => {
      const result = processResources(keyFile(contents === "missing" ? "" : contents));
      expect(result.ok).toBe(false);
      expect(result.output).toContain(message);
    },
    120_000,
  );
});
