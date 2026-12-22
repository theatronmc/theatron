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
} from "engine/modules/resource-pack/ports/resource-pack-compiler.port.ts";
import {
  resourcePackCompilerEnvironment,
  resourcePackCompilerExecutable,
  resourcePackCompilerTimeoutMs,
} from "engine/shared/environment/resource-pack.ts";

@Injectable()
export class ProcessResourcePackCompiler implements ResourcePackCompiler {
  constructor(@Optional() private readonly config?: ConfigService) {}

  async compile(
    input: ResourcePackBuildInput,
    sources: Map<string, Buffer>,
    signal?: AbortSignal,
  ): Promise<ResourcePackCompilerResult> {
    const executable = resourcePackCompilerExecutable();
    if (!executable) throw new Error("RESOURCE_PACK_COMPILER_EXECUTABLE is required by the build worker");
    const sandboxOn = this.config?.get<boolean>("gesture.sandbox") ?? false;
    const workspace = await mkdtemp(join(tmpdir(), "theatron-pack-"));
    const sourceDir = join(workspace, "sources");
    const outputDir = join(workspace, "output");
    try {
      await mkdir(sourceDir);
      await mkdir(outputDir);
      await writeFile(join(workspace, "input.json"), `${JSON.stringify(input)}\n`, { flag: "wx" });
      for (const [sha256, bytes] of sources) await writeFile(join(sourceDir, sha256), bytes, { flag: "wx" });
      await runCompiler(
        executable.includes("/") ? resolve(executable) : executable,
        [join(workspace, "input.json"), sourceDir, outputDir],
        sandboxOn ? "on" : "off",
        signal,
      );
      const artifact = JSON.parse(await readFile(join(outputDir, "result.json"), "utf8")) as ResourcePackArtifact;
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

const STOP_GRACE_MS = 5_000;

async function runCompiler(
  executable: string,
  args: [string, ...string[]],
  gestureSandbox: "on" | "off",
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw new Error("resource-pack compiler stopped before it started");
  const child = Bun.spawn([executable, ...args], {
    cwd: dirname(args[0]),
    env: {
      ...resourcePackCompilerEnvironment(),
      GESTURE_SANDBOX: gestureSandbox,
    },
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
    child.kill("SIGTERM");
    escalation = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
  };
  const timer = setTimeout(() => stop("timeout"), timeoutMs);
  const onAbort = () => stop("abort");
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const exitCode = await child.exited;
    if (stoppedBy === "timeout") throw new Error(`resource-pack compiler timeout after ${timeoutMs}ms`);
    if (stoppedBy === "abort") throw new Error("resource-pack compiler stopped: the worker is shutting down");
    if (exitCode !== 0) {
      const detail = (await stderr).slice(0, 2_048);
      const envelope = decodeResourcePackCompilerFailure(detail);
      if (envelope && !envelope.transient)
        throw new ResourcePackCompilerFailure(envelope.code, envelope.path, envelope.message);
      if (envelope) throw new Error(`resource-pack compiler ${envelope.path} step failed: ${envelope.message}`);
      throw new Error(`resource-pack compiler exited ${exitCode}: ${detail}`);
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    clearTimeout(timer);
    clearTimeout(escalation);
  }
}

const STAGING_ALLOWANCE_MS = 40_000;

function boundedTimeout(): number {
  return resourcePackCompilerTimeoutMs(
    RESOURCE_PACK_COMPILER_BUDGET_MS.gesture + RESOURCE_PACK_COMPILER_BUDGET_MS.central + STAGING_ALLOWANCE_MS,
  );
}
