import {
  type AuthoringResourceDiagnostic,
  type CapturedAuthoringPlacement,
  type CapturedAuthoringResource,
  type PublishCaptureCandidate,
  type RuntimeAsset,
  type RuntimeResource,
  type RuntimeSnapshotManifest,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "../runtime-kind-compiler.registry.ts";

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function authoredResource(
  owner: "component" | "placement",
  resource: CapturedAuthoringResource | CapturedAuthoringPlacement,
) {
  return {
    owner,
    kind: resource.kind,
    key: resource.key,
    label: resource.label,
    schemaVersion: resource.schemaVersion,
    body: resource.body,
  };
}

export function runtimeKey(
  origin: "direct",
  owner: "component" | "placement",
  key: string,
): string {
  return `${origin}:${owner}/${key}`;
}

export function readScenarioRuntimeSnapshot(
  scenarioVersion: PublishCaptureCandidate["composition"]["scenarioVersions"][number],
): RuntimeSnapshotManifest {
  const manifest = scenarioVersion.manifest;
  if (!isRuntimeSnapshotManifest(manifest)) {
    throw new RuntimeCompilationError([
      {
        code: "compile.scenario-manifest",
        path: "scenarioVersions",
        message: `Scenario version "${scenarioVersion.version}" does not contain a valid runtime snapshot.`,
        details: {
          version: scenarioVersion.version,
          contentHash: scenarioVersion.contentHash,
        },
      },
    ]);
  }
  if (manifest.contentHash !== scenarioVersion.contentHash) {
    throw new RuntimeCompilationError([
      {
        code: "compile.scenario-hash-mismatch",
        path: "scenarioVersions",
        message: `Scenario version "${scenarioVersion.version}" does not match the published content.`,
        details: {
          version: scenarioVersion.version,
          expectedContentHash: scenarioVersion.contentHash,
          actualContentHash: manifest.contentHash,
        },
      },
    ]);
  }
  return manifest;
}

function isRuntimeSnapshotManifest(
  value: unknown,
): value is RuntimeSnapshotManifest {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.formatVersion === 1 &&
    Array.isArray(candidate.resources) &&
    Array.isArray(candidate.assets) &&
    Array.isArray(candidate.requiredCapabilities) &&
    typeof candidate.contentHash === "string"
  );
}

export function prefixScenarioResources(
  resources: RuntimeResource[],
  origin: string,
): RuntimeResource[] {
  const keyMap = new Map(
    resources.map((resource) => [resource.key, `${origin}/${resource.key}`]),
  );
  return resources.map((resource) => ({
    ...resource,
    key: keyMap.get(resource.key)!,
    body: rewriteResourceReferences(resource.body, keyMap) as Record<
      string,
      unknown
    >,
  }));
}

function rewriteResourceReferences(
  value: unknown,
  keyMap: Map<string, string>,
): unknown {
  if (Array.isArray(value))
    return value.map((item) => rewriteResourceReferences(item, keyMap));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (
      typeof child === "string" &&
      isRuntimeResourceReferenceField(key) &&
      keyMap.has(child)
    ) {
      out[key] = keyMap.get(child);
    } else {
      out[key] = rewriteResourceReferences(child, keyMap);
    }
  }
  return out;
}

function isRuntimeResourceReferenceField(key: string): boolean {
  return key === "resourceKey" || key.endsWith("ResourceKey");
}

export function mergeAssets(assets: RuntimeAsset[]): RuntimeAsset[] {
  return [...new Map(assets.map((asset) => [asset.hash, asset])).values()].sort(
    (a, b) =>
      a.hash.localeCompare(b.hash) ||
      (a.logicalPath ?? "").localeCompare(b.logicalPath ?? ""),
  );
}

export function firstDuplicate(values: string[]): string | null {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) return value;
    seen.add(value);
  }
  return null;
}

export function unknownCompilerDiagnostic(
  error: unknown,
): AuthoringResourceDiagnostic {
  return {
    code: "compile.failed",
    path: "compile",
    message: "The publication cannot compile a resource.",
    details: {
      error: error instanceof Error ? error.message : String(error),
    },
  };
}
