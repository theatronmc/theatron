import { resolve } from "node:path";

export const revision = "f59168c3ce23158527ea7c3743ac16f18f96cf25";
const root = resolve(import.meta.dir, "../..");

export interface Entry {
  name: string;
  displayName: string;
  category?: string;
}

export async function registry(version: string, kind: "items" | "blocks" | "entities"): Promise<Entry[]> {
  const url = `https://raw.githubusercontent.com/PrismarineJS/minecraft-data/${revision}/data/pc/${version}/${kind}.json`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  const rows = await response.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error(`Empty registry at ${url}`);
  const names = new Set<string>();
  for (const row of rows) {
    if (
      typeof row?.name !== "string" ||
      !/^[a-z0-9_]+$/.test(row.name) ||
      typeof row.displayName !== "string" ||
      !row.displayName ||
      (kind === "entities" && (typeof row.category !== "string" || !row.category.trim())) ||
      names.has(row.name)
    ) {
      throw new Error(`Invalid or duplicate ${kind} entry in ${version}`);
    }
    names.add(row.name);
  }
  return rows;
}

export async function output(path: string, contents: string) {
  const file = Bun.file(resolve(root, path));
  if (process.argv.includes("--check")) {
    if ((await file.text()) !== contents) throw new Error(`Stale file: ${path}`);
  } else {
    await Bun.write(file, contents);
  }
  console.log(path);
}
