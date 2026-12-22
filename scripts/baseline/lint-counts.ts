import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ESLint, type Linter } from "eslint";

const HEADLINE_RULES = ["sonarjs/cognitive-complexity", "max-lines-per-function", "sonarjs/no-commented-code"];

export type RuleCounts = Record<string, number>;

export interface LintGroup {
  name: string;
  files: string[];
}

export interface LintCounts {
  rules: RuleCounts;
  planned: RuleCounts;
}

/** Messages without a rule id (a file that failed to parse) are counted under this key. */
export const FATAL_KEY = "(fatal)";

/** The export of the repository's ESLint config module that holds the rules planned but not applied yet. */
const PLANNED_EXPORT = "plannedQuality";

/** Flat config blocks the repository's config exports as `plannedQuality`; none when it exports nothing. */
async function loadPlannedBlocks(root: string): Promise<Linter.Config[]> {
  const module = (await import(pathToFileURL(join(root, "eslint.config.mjs")).href)) as Record<string, unknown>;
  const blocks = module[PLANNED_EXPORT];
  return Array.isArray(blocks) ? (blocks as Linter.Config[]) : [];
}

async function lintGroups(
  root: string,
  groups: LintGroup[],
  override: Linter.Config[] | undefined,
  keep: ((ruleId: string) => boolean) | null,
): Promise<Map<string, RuleCounts>> {
  const eslint = new ESLint({ cwd: root, warnIgnored: false, overrideConfig: override });
  const results = await eslint.lintFiles(groups.flatMap((group) => group.files));
  const groupOf = new Map(groups.flatMap((group) => group.files.map((file) => [file, group.name] as const)));
  const counts = new Map<string, RuleCounts>(groups.map((group) => [group.name, {}]));
  for (const result of results) {
    const target = counts.get(groupOf.get(result.filePath) ?? "");
    if (target === undefined) continue;
    for (const message of result.messages) {
      const key = message.ruleId ?? FATAL_KEY;
      if (message.ruleId !== null && keep !== null && !keep(message.ruleId)) continue;
      target[key] = (target[key] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * Counts violations per rule for each group of files, with the repository's own ESLint
 * config, then again with the planned rules switched on (only the planned rules are kept). The
 * planned rules come from the config module's `plannedQuality` export.
 */
export async function countLintViolations(root: string, groups: LintGroup[]): Promise<Map<string, LintCounts>> {
  const blocks = await loadPlannedBlocks(root);
  const planned = new Set(blocks.flatMap((block) => Object.keys(block.rules ?? {})));
  const current = await lintGroups(root, groups, undefined, null);
  const upcoming = await lintGroups(root, groups, blocks, (ruleId) => planned.has(ruleId));
  // The headline planned rules always show up, even at zero, so the goal is visible.
  const zeros = Object.fromEntries(HEADLINE_RULES.filter((rule) => planned.has(rule)).map((rule) => [rule, 0]));
  return new Map(
    groups.map((group) => [
      group.name,
      { rules: current.get(group.name) ?? {}, planned: { ...zeros, ...upcoming.get(group.name) } },
    ]),
  );
}
