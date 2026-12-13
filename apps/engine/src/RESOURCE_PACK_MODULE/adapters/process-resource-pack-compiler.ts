import { Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  decodeResourcePackCompilerFailure,
  RESOURCE_PACK_COMPILER_BUDGET_MS,
  type ResourcePackArtifact,
  type ResourcePackBuildInput,
} from "@apeyron-engineering/shared-types";
import {
  ResourcePackCompilerFailure,
  type ResourcePackCompiler,
  type ResourcePackCompilerResult,
} from "../ports/resource-pack-compiler.port.ts";

@Injectable()
export class ProcessResourcePackCompiler implements ResourcePackCompiler {
  // Optional so direct construction (e.g. in tests) still works with no DI container.
  // Absent config, or an absent `gesture.sandbox` key, both mean OFF (ADR-0113).
  constructor(@Optional() private readonly config?: ConfigService) {}

  async compile(
    input: ResourcePackBuildInput,
    sources: Map<string, Buffer>,
    signal?: AbortSignal,
  ): Promise<ResourcePackCompilerResult> {
    const executable = process.env.RESOURCE_PACK_COMPILER_EXECUTABLE;
    if (!executable)
      throw new Error(
        "RESOURCE_PACK_COMPILER_EXECUTABLE is required by the build worker",
      );
    // The gesture OS sandbox is opt-in via config; the flag reaches the spawned managed
    // compiler as GESTURE_SANDBOX. Default OFF when the key (or config) is missing.
    const sandboxOn = this.config?.get<boolean>("gesture.sandbox") ?? false;
    const workspace = await mkdtemp(join(tmpdir(), "theatron-pack-"));
    const sourceDir = join(workspace, "sources");
    const outputDir = join(workspace, "output");
    try {
      await mkdir(sourceDir);
      await mkdir(outputDir);
      await writeFile(
        join(workspace, "input.json"),
        `${JSON.stringify(input)}\n`,
        { flag: "wx" },
      );
      for (const [sha256, bytes] of sources)
        await writeFile(join(sourceDir, sha256), bytes, { flag: "wx" });
      await runCompiler(
        executable.includes("/") ? resolve(executable) : executable,
        [join(workspace, "input.json"), sourceDir, outputDir],
        sandboxOn ? "on" : "off",
        signal,
      );
      const artifact = JSON.parse(
        await readFile(join(outputDir, "result.json"), "utf8"),
      ) as ResourcePackArtifact;
      const bytes = await readFile(join(outputDir, "pack.zip"));
      if (!artifact.bedrock?.pack) return { bytes, artifact };
      const bedrock = {
        pack: await readFile(join(outputDir, "bedrock.mcpack")),
        mappings: await readFile(join(outputDir, "bedrock-mappings.json")),
      };
      return { bytes, artifact, bedrock };
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  }
}

/** How long a compiler asked to stop gets to kill its own children before it is SIGKILLed. */
const STOP_GRACE_MS = 5_000;

async function runCompiler(
  executable: string,
  args: string[],
  gestureSandbox: "on" | "off",
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw new Error("resource-pack compiler stopped before it started");
  const child = Bun.spawn([executable, ...args], {
    cwd: dirname(args[0]!),
    env: {
      PATH: process.env.PATH,
      JAVA_HOME: process.env.JAVA_HOME,
      TMPDIR: process.env.TMPDIR,
      GESTURE_SANDBOX: gestureSandbox,
      GESTURE_SANDBOX_IMAGE: process.env.GESTURE_SANDBOX_IMAGE,
      GESTURE_COMPILER_NODE: process.env.GESTURE_COMPILER_NODE,
      GESTURE_COMPILER_SCRIPT: process.env.GESTURE_COMPILER_SCRIPT,
      RESOURCE_PACK_CENTRAL_EXECUTABLE: process.env.RESOURCE_PACK_CENTRAL_EXECUTABLE,
      THEATRON_VANILLA_PACKS_DIR: process.env.THEATRON_VANILLA_PACKS_DIR,
    },
    // Nothing reads stdout: a pipe would fill and block a chatty compiler until the timeout.
    stdout: "ignore",
    stderr: "pipe",
  });
  const stderr = new Response(child.stderr).text();
  const timeoutMs = boundedTimeout();
  let stoppedBy: "timeout" | "abort" | undefined;
  let escalation: ReturnType<typeof setTimeout> | undefined;
  const stop = (reason: "timeout" | "abort") => {
    if (stoppedBy) return;
    stoppedBy = reason;
    // SIGTERM first: the managed compiler kills its JVM / Gesture children on it. SIGKILL
    // straight away would orphan them, still holding memory while the next build starts.
    child.kill("SIGTERM");
    escalation = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
  };
  const timer = setTimeout(() => stop("timeout"), timeoutMs);
  // A stopping worker aborts: the compile must not outlive the build it handed back.
  const onAbort = () => stop("abort");
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const exitCode = await child.exited;
    if (stoppedBy === "timeout")
      throw new Error(`resource-pack compiler timeout after ${timeoutMs}ms`);
    if (stoppedBy === "abort")
      throw new Error("resource-pack compiler stopped: the worker is shutting down");
    if (exitCode !== 0) {
      const detail = (await stderr).slice(0, 2_048);
      const envelope = decodeResourcePackCompilerFailure(detail);
      if (envelope && !envelope.transient)
        throw new ResourcePackCompilerFailure(
          envelope.code,
          envelope.path,
          envelope.message,
        );
      // A transient envelope (timeout, crash, OS error) stays a plain Error, so the worker
      // retries the build; its step and code lead the message the build diagnostic keeps.
      if (envelope)
        throw new Error(
          `resource-pack compiler ${envelope.path} step failed: ${envelope.message}`,
        );
      throw new Error(`resource-pack compiler exited ${exitCode}: ${detail}`);
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    clearTimeout(timer);
    clearTimeout(escalation);
  }
}

/** Staging, hashing and JVM start-up on top of the child processes' own budgets. */
const STAGING_ALLOWANCE_MS = 40_000;

/** Defaults above the managed compiler's own budgets; see RESOURCE_PACK_COMPILER_BUDGET_MS. */
function boundedTimeout(): number {
  const value = Number(
    // `||`: the `.env.example` line is present but empty, which must mean the default, not 0.
    process.env.RESOURCE_PACK_COMPILER_TIMEOUT_MS ||
      RESOURCE_PACK_COMPILER_BUDGET_MS.gesture +
        RESOURCE_PACK_COMPILER_BUDGET_MS.central +
        STAGING_ALLOWANCE_MS,
  );
  if (!Number.isSafeInteger(value) || value < 1_000 || value > 600_000) {
    throw new Error(
      "RESOURCE_PACK_COMPILER_TIMEOUT_MS must be between 1000 and 600000",
    );
  }
  return value;
}
