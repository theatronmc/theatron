import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { strToU8, zipSync } from "fflate";
import { RESOURCE_PACK_EXACT_TARGETS } from "../../packages/shared-types/src/resource-pack-contract.ts";

export interface BuiltModuleContribution {
  bytes: Buffer;
  sha256: string;
  sizeBytes: number;
  manifest: {
    contractVersion: 1;
    owner: string;
    exactTarget?: string;
    files: Array<{ path: string; sha256: string; sizeBytes: number }>;
  };
}

export async function buildModuleContribution(
  owner: string,
  sourceDirectory: string,
  exactTarget?: string,
): Promise<BuiltModuleContribution> {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(owner)) throw new Error("Contribution owner is invalid");
  if (exactTarget !== undefined && !(RESOURCE_PACK_EXACT_TARGETS as readonly string[]).includes(exactTarget)) {
    throw new Error("Contribution exact target is unsupported");
  }
  const root = resolve(sourceDirectory);
  const paths = (await walk(root)).sort();
  const files: Record<string, Uint8Array> = {};
  const manifestFiles: BuiltModuleContribution["manifest"]["files"] = [];
  for (const absolutePath of paths) {
    const path = relative(root, absolutePath).split(sep).join("/");
    if (!safePath(path)) throw new Error(`Unsafe contribution path: ${path}`);
    const bytes = Buffer.from(await readFile(absolutePath));
    if (bytes.length > 32 * 1024 * 1024) throw new Error(`Contribution file exceeds limit: ${path}`);
    files[`files/${path}`] = bytes;
    manifestFiles.push({ path, sha256: digest(bytes), sizeBytes: bytes.length });
  }
  const manifest = {
    contractVersion: 1 as const,
    owner,
    ...(exactTarget ? { exactTarget } : {}),
    files: manifestFiles,
  };
  const entries = { "manifest.json": strToU8(`${JSON.stringify(manifest)}\n`), ...files };
  const bytes = Buffer.from(
    zipSync(entries, {
      level: 9,
      mtime: new Date(1980, 0, 1),
    }),
  );
  return { bytes, sha256: digest(bytes), sizeBytes: bytes.length, manifest };
}

export async function writeModuleContribution(owner: string, sourceDirectory: string, outputPath: string) {
  const built = await buildModuleContribution(owner, sourceDirectory);
  await writeFile(outputPath, built.bytes, { flag: "wx" });
  return built;
}

async function walk(directory: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Contribution links are forbidden: ${path}`);
    if (entry.isDirectory()) result.push(...(await walk(path)));
    else if (entry.isFile()) result.push(path);
  }
  return result;
}

function safePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 512 &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    path.split("/").every((part) => part && part !== "." && part !== "..")
  );
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
