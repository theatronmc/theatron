import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SourceFileEntry } from "./types.ts";

type Prettier = typeof import("prettier");

async function isUnformatted(
  prettier: Prettier,
  path: string,
  ignorePath: string | undefined,
): Promise<boolean> {
  const info = await prettier.getFileInfo(path, { ignorePath });
  if (info.ignored) return false;
  const config = await prettier.resolveConfig(path);
  try {
    return !(await prettier.check(readFileSync(path, "utf8"), {
      ...config,
      filepath: path,
    }));
  } catch {
    return true;
  }
}

export async function countUnformatted(
  root: string,
  files: SourceFileEntry[],
): Promise<number | null> {
  try {
    const prettier = await import("prettier");
    const ignoreFile = join(root, ".prettierignore");
    const ignorePath = existsSync(ignoreFile) ? ignoreFile : undefined;
    const results = await Promise.all(
      files.map((file) =>
        isUnformatted(prettier, file.absolutePath, ignorePath),
      ),
    );
    return results.filter(Boolean).length;
  } catch {
    return null;
  }
}
