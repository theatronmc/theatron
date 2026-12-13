import { constants } from "node:fs";
import { lstat, open, opendir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import {
  DEFAULT_GESTURE_PREFLIGHT_LIMITS,
  preflightGestureBundle,
} from "./preflight.ts";

export async function buildGestureSourceBundle(
  directory: string,
): Promise<Uint8Array> {
  const root = resolve(directory);
  const metadata = await lstat(root);
  if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
    throw new Error("Source must be a directory without links");
  }
  const child = Bun.spawn(
    [
      process.execPath,
      fileURLToPath(import.meta.url),
      String(metadata.dev),
      String(metadata.ino),
      root,
    ],
    {
      cwd: fileURLToPath(new URL(".", import.meta.url)),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 5000,
    },
  );
  const [code, bytes, errors] = await Promise.all([
    child.exited,
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw new Error(errors.trim() || "Source packaging failed");
  // A packaged bundle is never empty. Accepting zero bytes here once produced a
  // talk-source.json describing the empty hash, which only failed much later as
  // `gesture.source-metadata` inside the pack worker (2026-09-11).
  if (bytes.byteLength === 0) throw new Error("Source packaging produced no bytes");
  return new Uint8Array(bytes);
}

async function packageCurrentDirectory(): Promise<Uint8Array> {
  if (!process.argv[4]) throw new Error("Source directory is required");
  process.chdir(process.argv[4]);
  const directory = await stat(".");
  if (
    String(directory.dev) !== process.argv[2] ||
    String(directory.ino) !== process.argv[3]
  ) {
    throw new Error("Source directory changed before packaging");
  }
  const limits = DEFAULT_GESTURE_PREFLIGHT_LIMITS;
  const files: Record<string, Uint8Array> = {};
  let totalBytes = 0;
  let entries = 0;
  for await (const entry of await opendir(".")) {
    if (++entries > limits.entries)
      throw new Error("Source entry limit exceeded");
    if (!entry.isFile() || entry.isSymbolicLink()) {
      throw new Error(
        "Source must be flat; directories, links and non-regular files are forbidden",
      );
    }
    if (entry.name === "AUTHORING.md") continue;
    if (
      entry.name.length > limits.pathBytes ||
      entry.name.includes("\\") ||
      !(
        entry.name === "manifest.json" ||
        entry.name.endsWith(".bbmodel") ||
        entry.name.endsWith(".png")
      )
    ) {
      throw new Error("Source contains an unsupported file or path");
    }
    if (Object.keys(files).length >= limits.files)
      throw new Error("Source file limit exceeded");
    const handle = await open(
      entry.name,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const before = await handle.stat();
      if (
        !before.isFile() ||
        before.size > limits.fileBytes ||
        totalBytes + before.size > limits.expandedBytes
      ) {
        throw new Error("Source file type or byte limit exceeded");
      }
      const bytes = new Uint8Array(before.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(
          bytes,
          length,
          bytes.length - length,
          null,
        );
        if (!bytesRead) break;
        length += bytesRead;
      }
      const after = await handle.stat();
      if (
        length !== before.size ||
        after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs ||
        after.ctimeMs !== before.ctimeMs
      ) {
        throw new Error("Source file changed during packaging");
      }
      totalBytes += length;
      files[entry.name] = bytes.subarray(0, length);
    } finally {
      await handle.close();
    }
  }
  const archive = zipSync(
    Object.fromEntries(
      Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    {
      level: 0,
      mtime: new Date(1980, 0, 1),
    },
  );
  const result = preflightGestureBundle(archive);
  if (!result.ok)
    throw new Error(
      result.diagnostics
        .map((item) => `${item.code}: ${item.message}`)
        .join("\n"),
    );
  return archive;
}

if (import.meta.main) {
  try {
    process.stdout.write(await packageCurrentDirectory());
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Source packaging failed"}\n`,
    );
    process.exitCode = 1;
  }
}
