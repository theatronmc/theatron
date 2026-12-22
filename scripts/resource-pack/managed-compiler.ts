#!/usr/bin/env bun
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  decodeResourcePackCompilerFailure,
  GESTURE_SET_COMPILER_VERSION,
  RESOURCE_PACK_COMPILER_BUDGET_MS,
  RESOURCE_PACK_COMPILER_MEMORY_MB,
  type ResourcePackBuildInput,
  type ResourcePackCompilerFailureEnvelope,
} from "../../packages/shared-types/src/resource-pack-contract.ts";
import { buildModuleContribution } from "./module-contribution.ts";

const MAX_GESTURE_SOURCES = 16;
/** Arguments of the sandboxed Gesture worker: request, staged source bundles, output. */
const GESTURE_WORKER_ARGS = ["/compiler.mjs", "/workspace/request.json", "/workspace/sources", "/workspace/files"];

/** Node runtime limits shared by local and Linux Gesture compiler launches. */
export const GESTURE_NODE_ARGS = ["--jitless", "--max-old-space-size=128", "--max-semi-space-size=8"] as const;

export async function compileManagedResourcePack(inputPath: string, sources: string, output: string): Promise<void> {
  const central = process.env.RESOURCE_PACK_CENTRAL_EXECUTABLE;
  if (!central) throw new Error("RESOURCE_PACK_CENTRAL_EXECUTABLE is required");
  const input: ResourcePackBuildInput = JSON.parse(await readFile(inputPath, "utf8"));
  let centralInput = inputPath;
  let workspace: string | undefined;
  try {
    if (input.gesture) {
      const gesture = input.gesture;
      if (gesture.compilerVersion !== GESTURE_SET_COMPILER_VERSION) throw new Error("gesture.compiler-version");
      // One source bundle per Bundled Gesture Catalog clip, each staged as `<sources>/<sha256>`.
      const declared = [...(Array.isArray(gesture.sources) ? gesture.sources : [])].sort((a, b) =>
        a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0,
      );
      if (
        declared.length < 1 ||
        declared.length > MAX_GESTURE_SOURCES ||
        new Set(declared.map((source) => source.sha256)).size !== declared.length
      )
        throw new Error("gesture.source-limit-or-duplicate");
      for (const source of declared)
        if (
          !/^[a-f0-9]{64}$/.test(source.sha256) ||
          !Number.isSafeInteger(source.sizeBytes) ||
          source.sizeBytes < 1 ||
          source.sizeBytes > 32 * 1024 * 1024
        )
          throw new Error("gesture.source-metadata");
      if (input.contributions.some((entry) => entry.owner === "gesture")) throw new Error("gesture.owner-collision");
      const verified: Array<{ sha256: string; bytes: Uint8Array }> = [];
      for (const source of declared) {
        const sourcePath = join(sources, source.sha256);
        if ((await stat(sourcePath)).size !== source.sizeBytes) throw new Error("gesture.source-integrity");
        const bytes = await readFile(sourcePath);
        if (createHash("sha256").update(bytes).digest("hex") !== source.sha256)
          throw new Error("gesture.source-integrity");
        verified.push({ sha256: source.sha256, bytes });
      }
      await mkdir(output, { recursive: true });
      workspace = await mkdtemp(join(output, "gesture-work-"));
      await writeFile(
        join(workspace, "request.json"),
        JSON.stringify({
          compilerVersion: gesture.compilerVersion,
          sources: declared.map(({ sha256, sizeBytes }) => ({ sha256, sizeBytes })),
          exactTarget: input.exactTarget,
        }),
        { flag: "wx" },
      );
      await mkdir(join(workspace, "sources"));
      for (const source of verified)
        await writeFile(join(workspace, "sources", `${source.sha256}.zip`), source.bytes, { flag: "wx" });
      await compileSandboxedGesture(workspace);
      const contribution = await buildModuleContribution("gesture", join(workspace, "files"), input.exactTarget);
      await writeFile(join(sources, contribution.sha256), contribution.bytes, {
        flag: "wx",
      });
      centralInput = join(workspace, "central-input.json");
      await writeFile(
        centralInput,
        JSON.stringify({
          ...input,
          gesture: undefined,
          contributions: [
            ...input.contributions,
            {
              owner: "gesture",
              contractVersion: 1,
              sha256: contribution.sha256,
              sizeBytes: contribution.sizeBytes,
              sourceKey: contribution.sha256,
            },
          ],
        }),
        { flag: "wx" },
      );
    }
    await run([central, centralInput, sources, output], RESOURCE_PACK_COMPILER_BUDGET_MS.central, "central", {
      // Read by the Gradle start script. A capped heap turns a pack too large for memory into
      // this build's retryable crash; the kernel would otherwise OOM-kill the whole worker.
      JAVA_OPTS: [
        `-Xmx${RESOURCE_PACK_COMPILER_MEMORY_MB.centralHeap}m`,
        "-XX:+ExitOnOutOfMemoryError",
        // One short-lived compile: the serial collector has the smallest footprint.
        "-XX:+UseSerialGC",
      ].join(" "),
      // The vanilla packs the Bedrock conversion of an uploaded pack reads (Sprint 200); without
      // them the conversion reports them missing and the Bedrock Pack keeps only the Items.
      ...(process.env.THEATRON_VANILLA_PACKS_DIR
        ? { THEATRON_VANILLA_PACKS_DIR: process.env.THEATRON_VANILLA_PACKS_DIR }
        : {}),
    });
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true });
  }
}

export async function compileSandboxedGesture(workspace: string): Promise<void> {
  workspace = await realpath(workspace);
  const script = process.env.GESTURE_COMPILER_SCRIPT;
  const node = process.env.GESTURE_COMPILER_NODE;
  if (!script || !node) throw new Error("GESTURE_COMPILER_SCRIPT and GESTURE_COMPILER_NODE are required");
  const scriptPath = resolve(script);
  const nodePath = resolve(node);
  // OS sandbox is opt-in (engine `gesture.sandbox`, passed as GESTURE_SANDBOX). Default OFF
  // (ADR-0113): every launch source is first-party and committed, so the namespace isolation
  // guards a non-live threat and its `bwrap` user-namespace requirement has no Kubernetes-safe
  // fallback. Resource limits (prlimit + Node heap caps) are kept in BOTH modes.
  const nodeArgs = GESTURE_NODE_ARGS;
  if (process.env.GESTURE_SANDBOX !== "on") {
    // Unsandboxed path: the worker sees real host paths instead of the bwrap remaps.
    const workerArgs = [
      scriptPath,
      join(workspace, "request.json"),
      join(workspace, "sources"),
      join(workspace, "files"),
    ];
    if (process.platform === "linux") {
      await run(
        [
          "/usr/bin/prlimit",
          "--cpu=15",
          "--fsize=16777216",
          "--nofile=64",
          "--as=2147483648",
          nodePath,
          ...nodeArgs,
          ...workerArgs,
        ],
        RESOURCE_PACK_COMPILER_BUDGET_MS.gesture,
        "gesture",
      );
      return;
    }
    // macOS/dev: prlimit is Linux-only; run the worker directly (heap caps still apply).
    await run([nodePath, ...nodeArgs, ...workerArgs], RESOURCE_PACK_COMPILER_BUDGET_MS.gesture, "gesture");
    return;
  }
  if (process.platform === "linux") {
    await run(
      [
        "/usr/bin/bwrap",
        "--unshare-all",
        "--die-with-parent",
        "--new-session",
        "--ro-bind",
        "/usr",
        "/usr",
        "--ro-bind",
        "/lib",
        "/lib",
        "--ro-bind-try",
        "/lib64",
        "/lib64",
        "--dev",
        "/dev",
        "--tmpfs",
        "/tmp",
        "--ro-bind",
        scriptPath,
        "/compiler.mjs",
        "--ro-bind",
        resolve(scriptPath, "../../node_modules"),
        "/node_modules",
        "--bind",
        workspace,
        "/workspace",
        "--chdir",
        "/workspace",
        "--clearenv",
        "--setenv",
        "PATH",
        "/usr/bin:/bin",
        "/usr/bin/prlimit",
        "--cpu=15",
        "--fsize=16777216",
        "--nofile=64",
        "--as=2147483648",
        nodePath,
        ...GESTURE_NODE_ARGS,
        ...GESTURE_WORKER_ARGS,
      ],
      RESOURCE_PACK_COMPILER_BUDGET_MS.gesture,
      "gesture",
    );
    return;
  }
  if (process.platform === "darwin") {
    const container = `theatron-gesture-${crypto.randomUUID()}`;
    try {
      await run(
        [
          "docker",
          "run",
          "--rm",
          "--pull=never",
          "--name",
          container,
          "--network=none",
          "--read-only",
          "--cap-drop=ALL",
          "--security-opt=no-new-privileges",
          "--memory=256m",
          "--memory-swap=256m",
          "--pids-limit=32",
          "--cpus=1",
          "--ulimit=cpu=15:15",
          "--ulimit=fsize=16777216:16777216",
          "--ulimit=nofile=64:64",
          "--user",
          `${process.getuid!()}:${process.getgid!()}`,
          "--mount",
          `type=bind,src=${scriptPath},dst=/compiler.mjs,readonly`,
          "--mount",
          `type=bind,src=${workspace},dst=/workspace`,
          "--tmpfs",
          "/tmp:rw,noexec,nosuid,size=16777216",
          // The worker argv is owned here, not by the image's ENTRYPOINT, so a locally built
          // sandbox image never has to be rebuilt when the request layout changes.
          "--entrypoint",
          "bun",
          process.env.GESTURE_SANDBOX_IMAGE ?? "theatron-gesture-sandbox:local",
          "run",
          ...GESTURE_WORKER_ARGS,
        ],
        RESOURCE_PACK_COMPILER_BUDGET_MS.gesture,
        "gesture",
      );
    } finally {
      await run(["docker", "rm", "--force", container], 5000, "cleanup").catch(() => undefined);
    }
    return;
  }
  throw new Error("gesture.sandbox-unavailable");
}

/**
 * A failure of the machinery rather than of the pack: a timeout, a signal, a crash without a
 * structured envelope, an OS error. The same input may compile on the next attempt, so the
 * worker must retry it instead of failing the build for good.
 */
export class TransientCompilerError extends Error {
  constructor(
    /** The step that failed, reported as the envelope's `path`. */
    readonly stage: "gesture" | "central" | "cleanup" | "compiler",
    message: string,
  ) {
    super(message);
  }
}

/** Children still running, killed when this process is told to stop (see the SIGTERM handler). */
const activeChildren = new Set<ChildProcess>();
/** The signal that stopped this compile; no further compile step may start after it. */
let interruptedBy: NodeJS.Signals | undefined;

async function run(
  command: string[],
  timeoutMs: number,
  stage: "gesture" | "central" | "cleanup",
  env: Record<string, string> = {},
): Promise<void> {
  // A step started after SIGTERM would outlive this process as an orphan. Cleanup still runs.
  if (interruptedBy && stage !== "cleanup")
    throw new TransientCompilerError("compiler", `compiler.interrupted: ${interruptedBy}`);
  await new Promise<void>((resolve, reject) => {
    const [program, ...args] = command;
    if (!program) {
      reject(new TransientCompilerError(stage, `${stage}.compiler-spawn: empty command`));
      return;
    }
    const child = spawn(program, args, {
      env: { PATH: process.env.PATH, NODE_ENV: "production", ...env },
      stdio: ["ignore", "ignore", "pipe"],
    });
    activeChildren.add(child);
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(0, 2048);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      activeChildren.delete(child);
      reject(new TransientCompilerError(stage, `${stage}.compiler-spawn: ${error.message}`));
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      activeChildren.delete(child);
      const envelope = decodeResourcePackCompilerFailure(stderr);
      if (interruptedBy) reject(new TransientCompilerError("compiler", `compiler.interrupted: ${interruptedBy}`));
      else if (timedOut) reject(new TransientCompilerError(stage, `${stage}.compiler-timeout`));
      else if (code === 0) resolve();
      // A structured envelope is the compiler rejecting this input: permanent. Re-serialized,
      // so a JVM warning printed before it cannot turn it into a crash.
      else if (envelope) reject(new Error(JSON.stringify(envelope)));
      // Killed (OOM killer, SIGKILL) or crashed with a stack trace: the machine, not the pack.
      else
        reject(
          new TransientCompilerError(
            stage,
            `${stage}.compiler-crashed: exited ${signal ?? code}: ${stderr}`.slice(0, 512),
          ),
        );
    });
  });
}

/** ENOSPC, EMFILE, ENOMEM, …: an OS resource ran out while staging files. */
function isSystemError(error: unknown): boolean {
  const candidate = error as { code?: unknown; syscall?: unknown };
  return typeof candidate?.code === "string" && typeof candidate.syscall === "string";
}

if (import.meta.main) {
  // The engine stops a compile that outlives its budget with SIGTERM. Exiting without killing
  // the children would leave the JVM or the Gesture worker running as an orphan that keeps its
  // memory and CPU while the next build starts.
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      interruptedBy = signal;
      if (activeChildren.size === 0) {
        writeFailure(new TransientCompilerError("compiler", `compiler.interrupted: ${signal}`));
        process.exit(1);
      }
      // Killed children reject their step, so `finally` cleanup (the macOS sandbox container,
      // the work directory) still runs before the failure is reported below.
      for (const child of activeChildren) child.kill("SIGKILL");
    });
  }
  try {
    const [input, sources, output] = process.argv.slice(2);
    if (!input || !sources || !output) throw new Error("compiler.arguments");
    await compileManagedResourcePack(resolve(input), resolve(sources), resolve(output));
  } catch (error) {
    writeFailure(error);
    process.exitCode = 1;
  }
}

function writeFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : "compiler.failed";
  const transient = error instanceof TransientCompilerError || isSystemError(error);
  // A child's own envelope (the compiler rejecting the pack) passes through unchanged.
  if (!transient && message.startsWith("{")) {
    process.stderr.write(message);
    return;
  }
  process.stderr.write(
    JSON.stringify({
      schemaVersion: 1,
      code: (message.split(":")[0] ?? message).slice(0, 96),
      path: error instanceof TransientCompilerError ? error.stage : "gesture",
      message: message.slice(0, 512),
      ...(transient ? { transient: true } : {}),
    } satisfies ResourcePackCompilerFailureEnvelope),
  );
}
