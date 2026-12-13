import type {
  StoryCondition,
  StoryScalar,
  StoryVariableBody as SharedStoryVariableBody,
  StoryVariableEvolution as SharedStoryVariableEvolution,
  StoryValueScope as SharedStoryValueScope,
  StoryValueType as SharedStoryValueType,
} from "@apeyron-engineering/shared-types";

export type StoryValueType = SharedStoryValueType;
export type StoryValueScope = SharedStoryValueScope;
export type StoryComparisonOperator =
  "eq" | "neq" | "gt" | "gte" | "lt" | "lte";
export type StoryVariableEvolution = SharedStoryVariableEvolution;
export type StoryVariableBody = SharedStoryVariableBody;

export interface StoryAuthoringResource {
  key: string;
  label: string;
  kind: "variable" | "external";
  type: StoryValueType;
  scope: StoryValueScope;
  publicAlias?: string;
  enumValues?: string[];
  updatedAt?: string;
  pending?: boolean;
}

export interface StoryResourceCreationRequest {
  allowExternal: boolean;
  allowedTypes: readonly StoryValueType[];
  allowedScopes: readonly StoryValueScope[];
  useResource: (resource: StoryAuthoringResource) => void;
}

export interface StoryResourceFilter {
  type?: StoryValueType;
  scopes: readonly StoryValueScope[];
  allowExternal: boolean;
  search: string;
}

export function storyResourceMatches(
  resource: StoryAuthoringResource,
  filter: StoryResourceFilter,
): boolean {
  return (
    (!filter.type || resource.type === filter.type) &&
    filter.scopes.includes(resource.scope) &&
    (filter.allowExternal || resource.kind !== "external") &&
    resource.label
      .toLowerCase()
      .includes(filter.search.trim().toLowerCase())
  );
}

export function recentStoryResources(
  resources: StoryAuthoringResource[],
  limit = 5,
): StoryAuthoringResource[] {
  return [...resources]
    .sort((left, right) => {
      if (!!left.pending !== !!right.pending) return left.pending ? -1 : 1;
      const recency = (right.updatedAt ?? "").localeCompare(
        left.updatedAt ?? "",
      );
      return recency || left.key.localeCompare(right.key);
    })
    .slice(0, limit);
}

export function storyPickerResources(
  resources: StoryAuthoringResource[],
  search: string,
): StoryAuthoringResource[] {
  const normalizedSearch = search.trim().toLowerCase();
  return normalizedSearch
    ? resources.filter((resource) =>
        resource.label.toLowerCase().includes(normalizedSearch),
      )
    : recentStoryResources(resources);
}

export function compatibleStoryOperators(
  type: StoryValueType,
): StoryComparisonOperator[] {
  return type === "integer" || type === "decimal"
    ? ["eq", "neq", "gt", "gte", "lt", "lte"]
    : ["eq", "neq"];
}

export function initialStoryValue(type: StoryValueType): StoryScalar {
  if (type === "boolean") return false;
  if (type === "enum") return "value";
  if (type === "decimal") return "0";
  return 0;
}

export function defaultStoryVariableBody(
  type: StoryValueType,
  scope: StoryValueScope,
  publicAlias?: string,
): StoryVariableBody {
  const identity = publicAlias ? { publicAlias } : {};
  if (type === "boolean")
    return { type, scope, initialValue: false, ...identity };
  if (type === "integer")
    return {
      type,
      scope,
      initialValue: 0,
      constraints: { min: 0, max: 1_000_000 },
      ...identity,
    };
  if (type === "decimal")
    return {
      type,
      scope,
      initialValue: "0",
      constraints: { min: "-1000000", max: "1000000", scale: 2 },
      ...identity,
    };
  return {
    type,
    scope,
    initialValue: "value",
    constraints: { values: ["value"] },
    ...identity,
  };
}

export function defaultStoryCondition(
  key: string,
  type: StoryValueType,
  kind: "variable" | "external" = "variable",
): StoryCondition {
  return {
    op: "eq",
    left:
      kind === "variable"
        ? { kind, variableKey: key }
        : { kind, externalKey: key },
    right: { kind: "literal", value: initialStoryValue(type) },
  };
}

function slug(value: string, separator: "-" | "_"): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, separator)
      .replace(new RegExp(`^\\${separator}+|\\${separator}+$`, "g"), "") ||
    "resource"
  );
}

export function nextPublicAlias(
  name: string,
  existing: ReadonlySet<string>,
): string {
  const base = slug(name, "_").slice(0, 56);
  if (!existing.has(base)) return base;
  let suffix = 2;
  while (existing.has(`${base}_${suffix}`)) suffix++;
  return `${base}_${suffix}`;
}

export function contextualResourceIdentity(
  name: string,
  _kind: "variable" | "external",
  existingAliases: ReadonlySet<string> = new Set(),
) {
  return namedResourceIdentity(name, "story", existingAliases);
}

export function namedResourceIdentity(
  name: string,
  namespace: string,
  existingAliases: ReadonlySet<string> = new Set(),
) {
  const publicAlias = nextPublicAlias(name, existingAliases);
  return { key: `${namespace}:${slug(name, "-").slice(0, 80)}`, publicAlias };
}
