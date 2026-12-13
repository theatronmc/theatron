import { createHash } from "node:crypto";
import {
  compileGestureBundles,
  GESTURE_SET_COMPILER_VERSION,
} from "./clip-set.ts";
import { buildGestureSkinMaterials } from "./skin-materials.ts";
import {
  PLUGIN_EXACT_TARGET_NAMES,
  type PluginExactTargetName,
} from "@apeyron-engineering/shared-types/plugin-targets.ts";

/** Every exact plugin lane seals Gestures; the list is the one shared-types keeps with targets.json. */
export type GestureExactTarget = PluginExactTargetName;

export interface GestureArtifactManifest {
  schemaVersion: 2;
  owner: "gesture";
  compilerVersion: typeof GESTURE_SET_COMPILER_VERSION;
  /** SHA-256 of every source bundle compiled into this set, ascending. */
  sources: string[];
  exactTarget: GestureExactTarget;
  artifacts: Array<{
    kind: "rig" | "clips" | "provenance" | "skin-index";
    path: string;
    sha256: string;
    sizeBytes: number;
  }>;
}

/**
 * Verifies each source bundle against its expected digest (same order), compiles the set and seals
 * the rig, clip set and provenance under one manifest.
 */
export function sealGestureArtifacts(
  sources: readonly Uint8Array[],
  expected: {
    sources: ReadonlyArray<{ sha256: string }>;
    compilerVersion: string;
    exactTarget: GestureExactTarget;
  },
): { manifest: GestureArtifactManifest; files: Record<string, Uint8Array> } {
  if (expected.compilerVersion !== GESTURE_SET_COMPILER_VERSION)
    throw new Error("gesture.compiler-version");
  if (
    !(PLUGIN_EXACT_TARGET_NAMES as readonly string[]).includes(
      expected.exactTarget,
    )
  )
    throw new Error("gesture.exact-target");
  if (
    !Array.isArray(expected.sources) ||
    sources.length === 0 ||
    sources.length !== expected.sources.length
  )
    throw new Error("gesture.source-count");
  sources.forEach((source, index) => {
    if (
      createHash("sha256").update(source).digest("hex") !==
      expected.sources[index]?.sha256
    )
      throw new Error("gesture.source-integrity");
  });
  const compiled = compileGestureBundles(sources);
  if (
    !compiled.ok ||
    !compiled.rigArtifact ||
    !compiled.clipArtifact ||
    !compiled.provenanceArtifact
  ) {
    throw new Error(
      `gesture.invalid-source: ${JSON.stringify(compiled.diagnostics).slice(0, 1024)}`,
    );
  }
  // The skin-independent pixel models are ordinary pack files; their skin index is sealed.
  const materials = buildGestureSkinMaterials(compiled.rig!);
  const files: Record<string, Uint8Array> = { ...materials.files };
  const artifacts: GestureArtifactManifest["artifacts"] = [];
  for (const [kind, artifact] of [
    ["rig", compiled.rigArtifact],
    ["clips", compiled.clipArtifact],
    ["provenance", compiled.provenanceArtifact],
    ["skin-index", materials.skinIndex],
  ] as const) {
    const path = `assets/theatron/gesture/artifacts/${kind}.json`;
    files[path] = artifact.bytes;
    artifacts.push({
      kind,
      path,
      sha256: artifact.sha256,
      sizeBytes: artifact.bytes.length,
    });
  }
  const manifest: GestureArtifactManifest = {
    schemaVersion: 2,
    owner: "gesture",
    compilerVersion: GESTURE_SET_COMPILER_VERSION,
    sources: expected.sources.map((source) => source.sha256).sort(),
    exactTarget: expected.exactTarget,
    artifacts,
  };
  files["assets/theatron/gesture/artifacts/manifest.json"] =
    new TextEncoder().encode(`${JSON.stringify(manifest)}\n`);
  return { manifest, files };
}
