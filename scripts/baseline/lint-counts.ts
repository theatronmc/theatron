import { ESLint, type Linter } from "eslint";
import sonarjs from "eslint-plugin-sonarjs";

// Rules that are not on in the repository's config yet. The planned pass turns them on so
// their counts can be followed down over time. Recommended SonarJS rules, minus the ones
// that are noise or need more than a source file, plus the three limits below.
const LEFT_OUT = ["todo-tag", "fixme-tag", "null-dereference", "argument-type"].map((name) => `sonarjs/${name}`);
const COGNITIVE_COMPLEXITY_LIMIT = 30;
const MAX_FUNCTION_LINES = 300;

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

function plannedRules(): Linter.RulesRecord {
  const rules: Linter.RulesRecord = { ...(sonarjs.configs.recommended.rules as Linter.RulesRecord) };
  for (const name of LEFT_OUT) delete rules[name];
  rules["sonarjs/cognitive-complexity"] = ["error", COGNITIVE_COMPLEXITY_LIMIT];
  rules["sonarjs/no-commented-code"] = "error";
  rules["max-lines-per-function"] = ["error", { max: MAX_FUNCTION_LINES }];
  return rules;
}

function overrideFor(rules: Linter.RulesRecord): Linter.Config[] {
  return [{ files: ["**/*.ts", "**/*.tsx"], plugins: { sonarjs }, rules }];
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
 * config, then again with the planned rules switched on (only the planned rules are kept).
 */
export async function countLintViolations(root: string, groups: LintGroup[]): Promise<Map<string, LintCounts>> {
  const planned = plannedRules();
  const current = await lintGroups(root, groups, undefined, null);
  const upcoming = await lintGroups(root, groups, overrideFor(planned), (ruleId) => ruleId in planned);
  // The headline planned rules always show up, even at zero, so the goal is visible.
  const zeros = Object.fromEntries(HEADLINE_RULES.map((rule) => [rule, 0]));
  return new Map(
    groups.map((group) => [
      group.name,
      { rules: current.get(group.name) ?? {}, planned: { ...zeros, ...upcoming.get(group.name) } },
    ]),
  );
}
