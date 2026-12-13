import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import {
  DEFAULT_GESTURE_PREFLIGHT_LIMITS,
  preflightGestureBundle,
} from "./preflight.ts";

class CliInputError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const [bundleArgument, outputFlag, outputArgument, ...extra] =
  process.argv.slice(2);

if (
  !bundleArgument ||
  outputFlag !== "--out" ||
  !outputArgument ||
  extra.length > 0
) {
  process.stderr.write(
    JSON.stringify({
      ok: false,
      code: "usage",
      message:
        "Usage: bun run gesture:preflight <bundle.zip> --out <report-directory>",
    }) + "\n",
  );
  process.exitCode = 2;
} else {
  try {
    const bundlePath = resolve(bundleArgument);
    const input = await lstat(bundlePath);
    if (
      !input.isFile() ||
      input.isSymbolicLink() ||
      extname(bundlePath) !== ".zip"
    ) {
      throw new CliInputError(
        "input_type",
        "Input must be one regular lowercase .zip file",
      );
    }
    if (input.size > DEFAULT_GESTURE_PREFLIGHT_LIMITS.archiveBytes) {
      throw new CliInputError(
        "archive_size_limit",
        "ZIP exceeds the compressed byte limit",
      );
    }
    const result = preflightGestureBundle(await readFile(bundlePath));
    const outputPath = resolve(outputArgument);
    await mkdir(outputPath, { recursive: true });
    await Promise.all([
      writeFile(
        resolve(outputPath, "inventory.json"),
        result.artifacts.inventory.bytes,
      ),
      writeFile(
        resolve(outputPath, "provenance.json"),
        result.artifacts.provenance.bytes,
      ),
      writeFile(
        resolve(outputPath, "diagnostics.json"),
        result.artifacts.diagnostics.bytes,
      ),
    ]);
    process.stdout.write(
      JSON.stringify({
        ok: result.ok,
        errors: result.diagnostics.filter((item) => item.severity === "error")
          .length,
        warnings: result.diagnostics.filter(
          (item) => item.severity === "warning",
        ).length,
        inventorySha256: result.artifacts.inventory.sha256,
        provenanceSha256: result.artifacts.provenance.sha256,
        diagnosticsSha256: result.artifacts.diagnostics.sha256,
      }) + "\n",
    );
    if (!result.ok) process.exitCode = 1;
  } catch (cause) {
    const failure =
      cause instanceof CliInputError
        ? cause
        : new CliInputError(
            "input_unreadable",
            "Gesture bundle could not be read or reported",
          );
    process.stderr.write(
      JSON.stringify({
        ok: false,
        code: failure.code,
        message: failure.message,
      }) + "\n",
    );
    process.exitCode = 1;
  }
}
