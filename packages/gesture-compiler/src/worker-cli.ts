import { readFile, mkdir, writeFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { sealGestureArtifacts } from "./sealed-artifacts.ts";

const MAX_SOURCES = 16;
const MAX_SOURCE_BYTES = 32 * 1024 * 1024;

// argv: request.json sourcesDir outDir — every source is read as `<sourcesDir>/<sha256>.zip`.
const [inputPath, sourcesPath, outputPath] = process.argv.slice(2);
try {
  if (!inputPath || !sourcesPath || !outputPath || process.argv.length !== 5)
    throw new Error("gesture.arguments");
  if ((await stat(inputPath)).size > 65_536)
    throw new Error("gesture.input-size");
  const input = JSON.parse(await readFile(inputPath, "utf8"));
  if (
    !Array.isArray(input.sources) ||
    input.sources.length < 1 ||
    input.sources.length > MAX_SOURCES
  )
    throw new Error("gesture.source-count");
  const sources: Uint8Array[] = [];
  for (const source of input.sources) {
    if (
      typeof source?.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(source.sha256) ||
      !Number.isSafeInteger(source.sizeBytes) ||
      source.sizeBytes < 1 ||
      source.sizeBytes > MAX_SOURCE_BYTES
    )
      throw new Error("gesture.source-metadata");
    const path = join(sourcesPath, `${source.sha256}.zip`);
    if ((await stat(path)).size !== source.sizeBytes)
      throw new Error("gesture.source-integrity");
    const bytes = await readFile(path);
    if (bytes.length !== source.sizeBytes)
      throw new Error("gesture.source-integrity");
    sources.push(bytes);
  }
  const result = sealGestureArtifacts(sources, input);
  await mkdir(outputPath);
  for (const [path, bytes] of Object.entries(result.files)) {
    const destination = join(outputPath, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: "wx" });
  }
} catch (error) {
  const message =
    error instanceof Error ? error.message : "gesture.compile-failed";
  process.stderr.write(
    `${JSON.stringify({ schemaVersion: 1, code: message.split(":")[0]?.slice(0, 96), path: "gesture", message: message.slice(0, 512) })}\n`,
  );
  process.exitCode = 1;
}
