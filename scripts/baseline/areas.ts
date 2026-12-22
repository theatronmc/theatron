import { join } from "node:path";
import type { Area, AreaName } from "./types.ts";

export const ENGINE_SRC = "apps/engine/src";
export const STUDIO_SRC = "apps/community-panel/studio/src";

const AREA_DIRS: Record<AreaName, string> = {
  engine: ENGINE_SRC,
  studio: STUDIO_SRC,
  packages: "packages",
  scripts: "scripts",
};

const AREA_NAMES = Object.keys(AREA_DIRS) as AreaName[];

export const STUDIO_SHARED_FOLDERS = new Set([
  "api",
  "components",
  "config",
  "hooks",
  "i18n",
  "lib",
  "stores",
  "testing",
  "types",
  "utils",
]);

export function areasOf(root: string): Area[] {
  return AREA_NAMES.map((name) => ({ name, dir: join(root, AREA_DIRS[name]) }));
}

export function engineModuleOf(pathInsideEngineSrc: string): string | null {
  const segments = pathInsideEngineSrc.split("/");
  const first = segments.at(0);
  const second = segments.at(1);
  const third = segments.at(2);
  if (first === "modules")
    return second !== undefined && (third !== undefined || !second.includes(".")) ? second : null;
  if (first === "shared" || first === "community") return first;
  return null;
}

export function owningFolderOf(area: AreaName, pathInsideArea: string): string {
  const segments = pathInsideArea.split("/");
  const first = segments.at(0) ?? "";
  if (first === ".." || segments.length < 2) {
    return first === ".." ? "(outside)" : "(root)";
  }
  if (area === "engine") return engineModuleOf(pathInsideArea) ?? "(root)";
  if (area === "studio" && first === "features" && segments.length > 2) {
    return `features/${segments.at(1)}`;
  }
  return first;
}
