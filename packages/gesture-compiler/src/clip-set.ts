import { createHash } from "node:crypto";
import {
  assembleClipV1,
  CLIP_V1_MAX_CLIPS,
  compileGestureBundle,
  encodeClipV1,
  type ClipV1,
  type GestureCompilationResult,
} from "./clip-v1.ts";
import type { GestureBundleDiagnostic } from "./preflight.ts";
import type { RigV1, RigV1Artifact } from "./rig-v1.ts";

/**
 * Names how a pack's clip set was built: several source bundles, one clip set.
 * The rig and clip artifacts themselves keep their `gesture-compiler-v1` format.
 * Must equal `GESTURE_SET_COMPILER_VERSION` in shared-types.
 */
export const GESTURE_SET_COMPILER_VERSION = "gesture-compiler-v2" as const;

export interface GestureSetDiagnostic extends GestureBundleDiagnostic {
  bundle?: number;
  bundleSha256?: string;
}

export interface GestureSetCompilationResult {
  ok: boolean;
  rig: RigV1 | null;
  rigArtifact: RigV1Artifact | null;
  clip: ClipV1 | null;
  clipArtifact: RigV1Artifact | null;
  provenanceArtifact: RigV1Artifact | null;
  diagnostics: GestureSetDiagnostic[];
}

interface CompiledBundle {
  index: number;
  sha256: string;
  compiled: GestureCompilationResult;
}

interface ReadyBundle extends CompiledBundle {
  rigArtifact: RigV1Artifact;
  clip: ClipV1;
}

function ready(bundle: CompiledBundle): ReadyBundle | null {
  const { rigArtifact, clip } = bundle.compiled;
  return rigArtifact && clip ? { ...bundle, rigArtifact, clip } : null;
}

/**
 * Compiles every source bundle on its own, then merges their clips into one clip set. All bundles
 * must compile to the same rig; clip ids are unique across the set, at most 16 in total.
 */
export function compileGestureBundles(archives: readonly Uint8Array[]): GestureSetCompilationResult {
  if (archives.length > CLIP_V1_MAX_CLIPS)
    return refused([setError("bundle_limit", `At most ${CLIP_V1_MAX_CLIPS} Gesture source bundles are allowed`)]);
  const bundles: CompiledBundle[] = archives.map((archive, index) => ({
    index,
    sha256: sha256(archive),
    compiled: compileGestureBundle(archive),
  }));
  const diagnostics: GestureSetDiagnostic[] = bundles.flatMap((bundle) =>
    bundle.compiled.diagnostics.map((item) => ({
      ...item,
      bundle: bundle.index,
      bundleSha256: bundle.sha256,
    })),
  );
  if (bundles.some((bundle) => !bundle.compiled.ok)) return refused(diagnostics);

  const readyBundles = bundles.map(ready).filter((bundle) => bundle !== null);
  const [first] = readyBundles;
  if (!first) return refused([setError("bundle_set_empty", "At least one Gesture source bundle is required")]);
  if (readyBundles.length !== bundles.length)
    return refused([setError("bundle_incomplete", "Every compiled source bundle must carry a rig and a clip")]);

  const rigSha256 = first.rigArtifact.sha256;
  const owners = new Map<string, number>();
  let total = 0;
  for (const bundle of readyBundles) {
    const clips = bundle.clip.clips;
    if (clips.length === 0)
      diagnostics.push(bundleError(bundle, "clip_missing", "A source bundle must contribute at least one clip"));
    if (bundle.rigArtifact.sha256 !== rigSha256)
      diagnostics.push(bundleError(bundle, "rig_mismatch", "Every source bundle must compile to the rig of bundle 0"));
    for (const clip of clips) {
      const owner = owners.get(clip.id);
      if (owner === undefined) owners.set(clip.id, bundle.index);
      else
        diagnostics.push({
          ...bundleError(bundle, "clip_duplicate", `Clip ${clip.id} is already declared by bundle ${owner}`),
          clip: clip.id,
        });
    }
    total += clips.length;
  }
  if (total > CLIP_V1_MAX_CLIPS)
    diagnostics.push(setError("clip_limit", `At most ${CLIP_V1_MAX_CLIPS} clips are allowed in a clip set`));
  if (diagnostics.some((item) => item.severity === "error")) return refused(diagnostics);

  const clip = assembleClipV1(readyBundles.flatMap((bundle) => bundle.clip.clips));
  const provenance = {
    schemaVersion: 2,
    compilerVersion: GESTURE_SET_COMPILER_VERSION,
    bundles: readyBundles
      .map((bundle) => ({
        sourceSha256: bundle.sha256,
        clipIds: bundle.clip.clips.map((item) => item.id),
        provenance: JSON.parse(
          new TextDecoder().decode(bundle.compiled.preflight.artifacts.provenance.bytes),
        ) as unknown,
      }))
      .sort((a, b) => compare(a.clipIds[0] ?? "", b.clipIds[0] ?? "")),
  };
  const provenanceBytes = new TextEncoder().encode(`${JSON.stringify(provenance)}\n`);
  return {
    ok: true,
    rig: first.compiled.rig,
    rigArtifact: first.compiled.rigArtifact,
    clip,
    clipArtifact: encodeClipV1(clip),
    provenanceArtifact: {
      bytes: provenanceBytes,
      sha256: sha256(provenanceBytes),
    },
    diagnostics,
  };
}

function refused(diagnostics: GestureSetDiagnostic[]): GestureSetCompilationResult {
  return {
    ok: false,
    rig: null,
    rigArtifact: null,
    clip: null,
    clipArtifact: null,
    provenanceArtifact: null,
    diagnostics,
  };
}

function setError(code: string, message: string): GestureSetDiagnostic {
  return { severity: "error", code, rule: `clip-set.${code}`, message };
}

function bundleError(bundle: CompiledBundle, code: string, message: string): GestureSetDiagnostic {
  return {
    ...setError(code, message),
    bundle: bundle.index,
    bundleSha256: bundle.sha256,
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
