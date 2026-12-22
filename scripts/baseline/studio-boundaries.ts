import { relative } from "node:path";
import { STUDIO_SHARED_FOLDERS } from "./areas.ts";
import { addEdge, listEdges, type EdgeCounts } from "./edge-counts.ts";
import {
  collectImports,
  pathInside,
  resolveTargetPath,
  type AliasMap,
} from "./imports.ts";
import type { SourceFileEntry, StudioBoundaryReport } from "./types.ts";

const SOURCE_EXTENSION = /\.(tsx?|jsx?)$/;

interface FeatureLocation {
  feature: string;
  inside: string;
}

function featureOf(pathInsideSrc: string): FeatureLocation | null {
  const [folder, feature, ...rest] = pathInsideSrc.split("/");
  if (folder !== "features" || feature === undefined) return null;
  return { feature, inside: rest.join("/").replace(SOURCE_EXTENSION, "") };
}

export function measureStudioBoundaries(
  files: SourceFileEntry[],
  studioSrc: string,
  aliases: AliasMap,
): StudioBoundaryReport {
  const bypasses: EdgeCounts = new Map();
  let sharedIntoFeatures = 0;
  for (const file of files) {
    const fromPath = relative(studioSrc, file.absolutePath);
    const fromFeature = featureOf(fromPath)?.feature;
    const fromShared = STUDIO_SHARED_FOLDERS.has(fromPath.split("/")[0] ?? "");
    for (const { specifier } of collectImports(file.source)) {
      const resolved = resolveTargetPath(file.absolutePath, specifier, aliases);
      const targetPath =
        resolved === null ? null : pathInside(studioSrc, resolved);
      const target = targetPath === null ? null : featureOf(targetPath);
      if (target === null) continue;
      if (fromShared) sharedIntoFeatures += 1;
      if (
        fromFeature === undefined ||
        fromFeature === target.feature ||
        target.inside === "public"
      )
        continue;
      addEdge(bypasses, fromFeature, target.feature);
    }
  }
  const bypassPairs = listEdges(bypasses).sort(
    (a, b) =>
      b.count - a.count ||
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to),
  );
  return {
    publicEntryBypasses: bypassPairs.reduce((sum, pair) => sum + pair.count, 0),
    bypassPairs,
    sharedFolderImportsIntoFeatures: sharedIntoFeatures,
  };
}
