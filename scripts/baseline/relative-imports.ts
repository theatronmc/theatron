import { dirname, relative, resolve } from "node:path";
import { owningFolderOf } from "./areas.ts";
import { collectImports, isRelativeSpecifier } from "./imports.ts";
import type { Area, SourceFileEntry } from "./types.ts";

export interface RelativeImportCounts {
  total: number;
  crossing: number;
}

export function countRelativeImports(
  area: Area,
  files: SourceFileEntry[],
): RelativeImportCounts {
  const counts: RelativeImportCounts = { total: 0, crossing: 0 };
  for (const file of files) {
    const fromUnit = owningFolderOf(
      area.name,
      relative(area.dir, file.absolutePath),
    );
    for (const { specifier } of collectImports(file.source)) {
      if (!isRelativeSpecifier(specifier)) continue;
      const target = resolve(dirname(file.absolutePath), specifier);
      counts.total += 1;
      if (owningFolderOf(area.name, relative(area.dir, target)) !== fromUnit)
        counts.crossing += 1;
    }
  }
  return counts;
}
