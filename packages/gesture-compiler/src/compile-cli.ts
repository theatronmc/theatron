import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { DEFAULT_GESTURE_PREFLIGHT_LIMITS } from "./preflight.ts";
import { compileGestureBundle } from "./clip-v1.ts";

const [bundleArgument, outputFlag, outputArgument, ...extra] =
  process.argv.slice(2);
if (
  !bundleArgument ||
  outputFlag !== "--out" ||
  !outputArgument ||
  extra.length > 0
) {
  process.stderr.write(
    `${JSON.stringify({ ok: false, code: "usage", message: "Usage: bun run gesture:compile <bundle.zip> --out <artifact-directory>" })}\n`,
  );
  process.exitCode = 2;
} else {
  try {
    const bundlePath = resolve(bundleArgument);
    const input = await lstat(bundlePath);
    if (
      !input.isFile() ||
      input.isSymbolicLink() ||
      extname(bundlePath) !== ".zip" ||
      input.size > DEFAULT_GESTURE_PREFLIGHT_LIMITS.archiveBytes
    )
      throw new Error("Input must be one bounded regular lowercase .zip file");
    const result = compileGestureBundle(await readFile(bundlePath));
    const outputPath = resolve(outputArgument);
    await mkdir(outputPath, { recursive: true });
    await Promise.all([
      writeFile(
        resolve(outputPath, "inventory.json"),
        result.preflight.artifacts.inventory.bytes,
      ),
      writeFile(
        resolve(outputPath, "provenance.json"),
        result.preflight.artifacts.provenance.bytes,
      ),
      writeFile(
        resolve(outputPath, "diagnostics.json"),
        new TextEncoder().encode(
          `${JSON.stringify({ schemaVersion: 1, diagnostics: result.diagnostics })}\n`,
        ),
      ),
      ...(result.ok && result.rigArtifact
        ? [
            writeFile(
              resolve(outputPath, "rig-v1.json"),
              result.rigArtifact.bytes,
            ),
          ]
        : []),
      ...(result.ok && result.clipArtifact
        ? [
            writeFile(
              resolve(outputPath, "clip-v1.json"),
              result.clipArtifact.bytes,
            ),
          ]
        : []),
    ]);
    process.stdout.write(
      `${JSON.stringify({ ok: result.ok, rigSha256: result.rigArtifact?.sha256 ?? null, clipSha256: result.clipArtifact?.sha256 ?? null, errors: result.diagnostics.filter((item) => item.severity === "error").length, warnings: result.diagnostics.filter((item) => item.severity === "warning").length })}\n`,
    );
    if (!result.ok) process.exitCode = 1;
  } catch {
    process.stderr.write(
      `${JSON.stringify({ ok: false, code: "input_unreadable", message: "Gesture bundle could not be compiled" })}\n`,
    );
    process.exitCode = 1;
  }
}
