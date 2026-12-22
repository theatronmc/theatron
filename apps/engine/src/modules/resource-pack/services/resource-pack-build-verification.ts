import { createHash } from "node:crypto";
import { Unzip, UnzipInflate } from "fflate";
import {
  RESOURCE_PACK_CONTRACT_VERSION,
  RESOURCE_PACK_LIMITS,
  RESOURCE_PACK_TARGET_METADATA,
  type ResourcePackArtifact,
  type ResourcePackBedrockOutput,
  type ResourcePackBuildInput,
  type ResourcePackDiagnostic,
  type ResourcePackNormalizedEntry,
} from "@apeyron-engineering/shared-types";
import { ResourcePackCompilerFailure } from "engine/modules/resource-pack/ports/resource-pack-compiler.port.ts";
import type { ResourcePackBedrockFiles } from "engine/modules/resource-pack/ports/resource-pack-artifact-storage.port.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

/** The resource-pack protocol identifies a pack by its SHA-1, so the digest cannot change. */
function minecraftSha1Of(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha1").update(bytes).digest("hex");
}

export class ResourcePackBuildFailure extends Error {
  constructor(
    readonly code: string,
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

/** A job held its worker slot past the build deadline: whatever hung, the build is retried. */
export class ResourcePackBuildDeadlineExceeded extends Error {
  readonly code = "worker.deadline";

  constructor(readonly deadlineSeconds: number) {
    super(`resource-pack build exceeded its ${deadlineSeconds}s deadline`);
  }
}

export function verifyCompilerResult(
  input: Pick<ResourcePackBuildInput, "exactTarget" | "compilerVersion" | "presentationInputHash" | "gesture">,
  artifact: ResourcePackArtifact,
  bytes: Buffer,
): void {
  const target = RESOURCE_PACK_TARGET_METADATA[input.exactTarget];
  const artifactSha256 = createHash("sha256").update(bytes).digest("hex");
  let entriesMatch: boolean;
  let gestureManifest: unknown;
  try {
    entriesMatch =
      Array.isArray(artifact.entries) &&
      JSON.stringify(orderedEntries(artifact.entries)) ===
        JSON.stringify(
          readZipEntries(bytes, (value) => {
            gestureManifest = value;
          }),
        );
  } catch {
    throw new ResourcePackBuildFailure("compiler.integrity", "result", "compiler output ZIP or manifest is invalid");
  }
  if (
    artifact.contractVersion !== RESOURCE_PACK_CONTRACT_VERSION ||
    artifact.exactTarget !== input.exactTarget ||
    artifact.compilerVersion !== input.compilerVersion ||
    artifact.presentationInputHash !== input.presentationInputHash ||
    !target ||
    artifact.packFormat !== target.packFormat ||
    artifact.protocolMin !== target.protocol ||
    artifact.protocolMax !== target.protocol ||
    artifact.sizeBytes !== bytes.length ||
    artifact.artifactSha256 !== artifactSha256 ||
    artifact.minecraftSha1 !== minecraftSha1Of(bytes) ||
    artifact.uuid !== deterministicUuid(artifactSha256) ||
    !Array.isArray(artifact.diagnostics) ||
    artifact.diagnostics.length > 0 ||
    !entriesMatch ||
    !gestureMatches(input, artifact.entries, gestureManifest)
  ) {
    throw new ResourcePackBuildFailure(
      "compiler.integrity",
      "result",
      "compiler output does not match its captured input or bytes",
    );
  }
}

/**
 * The Bedrock half of a Bedrock build, as far as its bytes prove it. It never fails the build
 * (ADR-0152 §5): output that does not match its files becomes a Bedrock failure.
 */
export function verifiedBedrockOutput(
  input: Pick<ResourcePackBuildInput, "bedrock">,
  artifact: ResourcePackArtifact,
  files: ResourcePackBedrockFiles | undefined,
): ResourcePackBedrockOutput | null {
  if (!input.bedrock) return null;
  const output = artifact.bedrock;
  if (!output) return { pack: null, items: [], failure: "The compiler returned no Bedrock output." };
  const pack = output.pack;
  if (!pack) return output;
  const matches = (bytes: Buffer | undefined, sha256: string, sizeBytes: number) =>
    bytes !== undefined && bytes.length === sizeBytes && createHash("sha256").update(bytes).digest("hex") === sha256;
  if (
    !matches(files?.pack, pack.sha256, pack.sizeBytes) ||
    !matches(files?.mappings, pack.mappingsSha256, pack.mappingsSizeBytes)
  )
    return { pack: null, items: [], failure: "The Bedrock Pack does not match what the compiler reported." };
  return output;
}

export function classifyResourcePackBuildFailure(error: unknown): {
  code: string;
  diagnostics: ResourcePackDiagnostic[];
  retryable: boolean;
} {
  if (error instanceof ResourcePackBuildDeadlineExceeded) {
    return {
      code: error.code,
      diagnostics: [{ code: error.code, path: "build", message: error.message }],
      retryable: true,
    };
  }
  if (error instanceof ResourcePackBuildFailure || error instanceof ResourcePackCompilerFailure) {
    return {
      code: error.code,
      diagnostics: [{ code: error.code, path: error.path, message: error.message }],
      retryable: false,
    };
  }
  const message = error instanceof Error ? error.message : "unknown resource-pack build failure";
  const code = message.includes("timeout") ? "compiler.timeout" : "build.internal";
  return {
    code,
    diagnostics: [{ code, path: "build", message: message.slice(0, 512) }],
    retryable: true,
  };
}

function readZipEntries(
  bytes: Buffer,
  captureGestureManifest: (value: unknown) => void,
): ResourcePackNormalizedEntry[] {
  const entries: ResourcePackNormalizedEntry[] = [];
  let expandedBytes = 0;
  let failure: Error | undefined;
  const unzip = new Unzip((file) => {
    if (failure) return;
    if (!safeEntryPath(file.name) || entries.length >= RESOURCE_PACK_LIMITS.files) {
      failure = new Error("resource-pack ZIP entry metadata is unsafe");
      return;
    }
    const digest = createHash("sha256");
    const manifestChunks: Uint8Array[] = [];
    const isGestureManifest = file.name === "assets/theatron/gesture/artifacts/manifest.json";
    let sizeBytes = 0;
    file.ondata = (error, chunk, final) => {
      if (failure) return;
      if (error) {
        failure = error;
        return;
      }
      sizeBytes += chunk.byteLength;
      expandedBytes += chunk.byteLength;
      if (sizeBytes > RESOURCE_PACK_LIMITS.assetBytes || expandedBytes > RESOURCE_PACK_LIMITS.zipOutputBytes) {
        failure = new Error("resource-pack ZIP expands beyond its limits");
        file.terminate?.();
        return;
      }
      digest.update(chunk);
      if (isGestureManifest) {
        if (sizeBytes > 256 * 1024) {
          failure = new Error("gesture artifact manifest is oversized");
          file.terminate?.();
          return;
        }
        manifestChunks.push(chunk);
      }
      if (final) {
        if (isGestureManifest) captureGestureManifest(JSON.parse(Buffer.concat(manifestChunks).toString("utf8")));
        entries.push({
          path: file.name,
          sha256: digest.digest("hex"),
          sizeBytes,
        });
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  try {
    unzip.push(bytes, true);
  } catch (error) {
    failure ??= error instanceof Error ? error : new Error("resource-pack ZIP is invalid");
  }
  if (failure) throw failure;
  return orderedEntries(entries);
}

function gestureMatches(
  input: Pick<ResourcePackBuildInput, "gesture" | "exactTarget">,
  entries: ResourcePackNormalizedEntry[],
  value: unknown,
): boolean {
  if (!input.gesture) return value === undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const manifest = value as Record<string, unknown>;
  if (
    manifest.schemaVersion !== 2 ||
    manifest.owner !== "gesture" ||
    !Array.isArray(manifest.sources) ||
    JSON.stringify(manifest.sources) !==
      JSON.stringify(input.gesture.sources.map(({ sha256 }) => sha256).sort(compareCodeUnits)) ||
    manifest.compilerVersion !== input.gesture.compilerVersion ||
    manifest.exactTarget !== input.exactTarget ||
    !Array.isArray(manifest.artifacts) ||
    manifest.artifacts.length !== 4
  )
    return false;
  const artifacts: unknown[] = manifest.artifacts;
  return ["rig", "clips", "provenance", "skin-index"].every((kind, index) => {
    const candidate = artifacts[index];
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
    const artifact = candidate as Record<string, unknown>;
    const path = `assets/theatron/gesture/artifacts/${kind}.json`;
    const entry = entries.find((candidate) => candidate.path === path);
    return (
      artifact?.kind === kind &&
      artifact.path === path &&
      !!entry &&
      artifact.sha256 === entry.sha256 &&
      artifact.sizeBytes === entry.sizeBytes
    );
  });
}

function orderedEntries(entries: ResourcePackNormalizedEntry[]): ResourcePackNormalizedEntry[] {
  return [...entries].sort((left, right) => left.path.localeCompare(right.path));
}

function safeEntryPath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 512 &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
}

function deterministicUuid(hash: string): string {
  const chars = hash.slice(0, 32).split("");
  chars[12] = "5";
  chars[16] = ((Number.parseInt(chars[16] ?? "", 16) & 3) | 8).toString(16);
  const value = chars.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}
