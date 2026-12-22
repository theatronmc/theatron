import { validateLiteralInputBindings } from "./literal-inputs";
import { validateExtensionEntryConfiguration } from "./entry-configuration";
import { EXTENSION_LIMITS, extensionDigest } from "./canonical";
import { validateConfigurationDefinition, validateExtensionConfiguration } from "./configuration-validation";
import { validateExtensionGrammar } from "./grammar-validation";
import type {
  ExtensionDataType,
  ExtensionDiagnostic,
  ExtensionEntry,
  ExtensionManifest,
  ExtensionRelease,
  ExtensionSchemaNode,
  ExtensionValidation,
} from "./types";

export function sameExtensionType(left: ExtensionDataType, right: ExtensionDataType): boolean {
  return (
    left.kind === right.kind &&
    left.target === right.target &&
    (left.kind !== "structured" ||
      (left.schema !== undefined &&
        right.schema !== undefined &&
        extensionDigest(left.schema) === extensionDigest(right.schema)))
  );
}

interface EntryCheck {
  entry: ExtensionEntry;
  errors: ExtensionDiagnostic[];
  nodes: ReadonlyMap<string, ExtensionSchemaNode>;
  fail(path: string, message: string): void;
  unique(ids: string[], path: string): void;
}

function checkDataType({ errors, fail }: EntryCheck, value: ExtensionDataType, path: string) {
  if (["reference", "structured"].includes(value.kind) !== (value.target !== undefined))
    fail(path, "Reference and structured types require a target identity");
  if ((value.kind === "structured") !== (value.schema !== undefined))
    fail(path, "Only structured types require a schema");
  if (value.kind === "structured" && value.schema) {
    errors.push(...validateConfigurationDefinition(value.schema));
    const root = value.schema.nodes.find((node) => node.id === value.schema!.root);
    if (!root || root.kind !== "object") fail(path, "Structured values require an object root");
  }
}

function checkDeclaredPorts(check: EntryCheck) {
  const { entry, fail, unique } = check;
  unique(
    entry.ports.map((p) => p.id),
    "ports",
  );
  unique(
    entry.consumes.map((c) => c.key),
    "consumes",
  );
  unique(
    entry.produces.map((c) => c.key),
    "produces",
  );
  for (const context of [...entry.consumes, ...entry.produces])
    checkDataType(check, context.type, `context.${context.key}`);
  for (const port of entry.ports) {
    if ((port.channel === "execution") !== (port.type === undefined))
      fail(`ports.${port.id}`, "Execution ports are untyped; value/condition ports require a type");
    if (port.type) checkDataType(check, port.type, `ports.${port.id}`);
    if (port.channel === "condition" && port.type?.kind !== "boolean")
      fail(`ports.${port.id}`, "Conditions produce boolean values");
  }
}

function checkEvaluatorShape({ entry, fail }: EntryCheck, evaluator: boolean) {
  const outputs = entry.ports.filter((p) => p.direction === "output");
  if (evaluator && (outputs.length !== 1 || outputs[0]?.channel !== entry.family))
    fail("ports", "Evaluators return exactly one result on their family channel");
  if (evaluator && entry.produces.length > 1) fail("produces", "Evaluators produce at most their single result");
  if (entry.family === "event" && (entry.consumes.length || entry.ports.some((p) => p.direction === "input")))
    fail("ports", "Event subscriptions cannot consume occurrence inputs");
}

function checkPortContexts({ entry, fail, unique }: EntryCheck, evaluator: boolean) {
  const inputBindings = entry.ports
    .filter((p) => p.direction === "input" && p.context !== undefined)
    .map((p) => p.context!);
  unique(inputBindings, "ports.context");
  for (const port of entry.ports) {
    if (port.channel === "execution") {
      if (port.context !== undefined) fail(`ports.${port.id}`, "Execution ports cannot bind context");
      continue;
    }
    const declarations = port.direction === "input" ? entry.consumes : entry.produces;
    const unboundResult = evaluator && port.direction === "output" && declarations.length === 0;
    if (unboundResult) {
      if (port.context !== undefined) fail(`ports.${port.id}`, "Result context requires a produced declaration");
    } else {
      const declaration = declarations.find((c) => c.key === port.context);
      if (!declaration || !port.type || !sameExtensionType(declaration.type, port.type))
        fail(`ports.${port.id}`, "Data ports must bind a matching declared context key and type");
    }
  }
}

const LIFECYCLE_MODES = {
  event: "occurrence",
  condition: "evaluation",
  value: "evaluation",
  action: "action",
  behavior: "managed",
};

function checkLifecycle({ entry, fail }: EntryCheck, modules: ReadonlySet<string>) {
  if (entry.lifecycle.mode !== LIFECYCLE_MODES[entry.family])
    fail("lifecycle.mode", "Lifecycle does not match entry family");
  if (!modules.has(entry.lifecycle.contract))
    fail("lifecycle.contract", "Lifecycle contract must be a declared module dependency");
  if (entry.presentation.guide && !modules.has(entry.presentation.guide))
    fail("presentation.guide", "Guide must be a declared module authoring contract");
  if (["event", "condition", "value"].includes(entry.family) && entry.lifecycle.effect !== "none")
    fail("lifecycle.effect", "Events and evaluations cannot declare side effects");
  if (entry.lifecycle.thread === "pure" && entry.lifecycle.effect !== "none")
    fail("lifecycle.thread", "Pure execution cannot produce effects");
}

function checkFamilyPorts({ entry, fail }: EntryCheck) {
  if ((entry.family === "condition" || entry.family === "value") && entry.ports.some((p) => p.channel === "execution"))
    fail("ports", "Evaluation entries do not accept execution edges");
  if (entry.family === "event" && !entry.ports.some((p) => p.direction === "output" && p.channel === "execution"))
    fail("ports", "Events require an execution output");
  if (
    ["action", "behavior"].includes(entry.family) &&
    !entry.ports.some((p) => p.direction === "input" && p.channel === "execution")
  )
    fail("ports", "Actions and behaviors require an execution input");
}

function checkPresentationLabels({ entry, nodes, fail, unique }: EntryCheck) {
  unique(
    (entry.presentation.ports ?? []).map((row) => row.port),
    "presentation.ports",
  );
  for (const binding of entry.presentation.ports ?? []) {
    if (!entry.ports.some((port) => port.id === binding.port))
      fail("presentation.ports", "Port label must bind a declared port");
  }
  unique(
    (entry.presentation.variants ?? []).map((row) => `${row.schema}.${row.variant}`),
    "presentation.variants",
  );
  for (const binding of entry.presentation.variants ?? []) {
    const choice = nodes.get(binding.schema);
    if (choice?.kind !== "choice" || !choice.variants.some((variant) => variant.key === binding.variant))
      fail("presentation.variants", "Variant label must bind a declared tagged choice");
  }
  unique(
    (entry.presentation.enumValues ?? []).map((row) => `${row.schema}.${row.value}`),
    "presentation.enumValues",
  );
  for (const binding of entry.presentation.enumValues ?? []) {
    const enumeration = nodes.get(binding.schema);
    if (enumeration?.kind !== "enum" || !enumeration.values.includes(binding.value))
      fail("presentation.enumValues", "Enum label must bind a declared enum value");
  }
}

const WIDGETS = {
  boolean: "toggle",
  integer: "number",
  decimal: "number",
  string: "text",
  enum: "select",
  reference: "resource",
  object: "group",
  list: "list",
  choice: "choice",
};

function checkControls({ entry, nodes, fail, unique }: EntryCheck) {
  unique(
    entry.presentation.controls.map((c) => `${c.schema}.${c.field}`),
    "presentation.controls",
  );
  for (const control of entry.presentation.controls) {
    const parent = nodes.get(control.schema);
    const field = parent?.kind === "object" ? parent.fields.find((f) => f.key === control.field) : undefined;
    const node = field && nodes.get(field.schema);
    if (!node || WIDGETS[node.kind] !== control.widget)
      fail(`presentation.${control.field}`, "Control must bind a compatible schema field");
    if (control.visibleWhen) {
      const sibling =
        parent?.kind === "object" ? parent.fields.find((f) => f.key === control.visibleWhen!.field) : undefined;
      const siblingNode = sibling && nodes.get(sibling.schema);
      if (
        !siblingNode ||
        !["boolean", "integer", "string", "enum", "decimal"].includes(siblingNode.kind) ||
        validateExtensionConfiguration(entry.configuration, control.visibleWhen.equals, siblingNode.id).length
      )
        fail(`presentation.${control.field}`, "Visibility compares a valid scalar sibling value");
    }
  }
}

function checkConstraints({ entry, nodes, fail }: EntryCheck) {
  for (const constraint of entry.constraints) {
    const parent = nodes.get(constraint.schema);
    const field = (key: string) =>
      parent?.kind === "object" ? nodes.get(parent.fields.find((f) => f.key === key)?.schema ?? "") : undefined;
    const left = field(constraint.left),
      right = field(constraint.right);
    if (!left || !right) {
      fail("constraints", "Constraint must refer to fields of the declared object");
      continue;
    }
    if (
      constraint.operator === "less-or-equal" &&
      (left.kind !== right.kind || !["integer", "decimal"].includes(left.kind))
    )
      fail("constraints", "Ordered constraint requires matching numeric fields");
    if (
      constraint.operator === "equal" &&
      (left.kind !== right.kind || !["boolean", "integer", "decimal", "string", "enum"].includes(left.kind))
    )
      fail("constraints", "Equality requires matching scalar fields");
    if (constraint.operator === "requires" && left.kind !== "boolean")
      fail("constraints", "Requires is gated by a boolean field");
  }
}

function validateEntry(entry: ExtensionEntry, modules: Set<string>): ExtensionDiagnostic[] {
  const errors: ExtensionDiagnostic[] = [
    ...validateConfigurationDefinition(entry.configuration),
    ...validateLiteralInputBindings(entry),
  ];
  const fail = (path: string, message: string) => errors.push({ code: "extension.entry", path, message });
  const check: EntryCheck = {
    entry,
    errors,
    nodes: new Map(entry.configuration.nodes.map((n) => [n.id, n])),
    fail,
    unique: (ids, path) => {
      if (new Set(ids).size !== ids.length) fail(path, "Duplicate identifier");
    },
  };
  checkDeclaredPorts(check);
  const evaluator = entry.family === "condition" || entry.family === "value";
  checkEvaluatorShape(check, evaluator);
  checkPortContexts(check, evaluator);
  checkLifecycle(check, modules);
  checkFamilyPorts(check);
  checkPresentationLabels(check);
  checkControls(check);
  checkConstraints(check);
  if (!errors.length)
    for (const node of entry.configuration.nodes) {
      if (Object.hasOwn(node, "default"))
        errors.push(...validateExtensionEntryConfiguration(entry, node.default, node.id));
    }
  return errors;
}

function comparePluginVersions(left: string, right: string): number {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < 4; i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Whether a grammar-valid provider version range admits at least one version. */
function admitsSomeVersion(range: string): boolean {
  const [min, max] = range.split("..") as [string, string];
  if (!max) return true;
  const inclusive = max.startsWith("<=");
  const order = comparePluginVersions(min, max.slice(inclusive ? 2 : 1));
  return inclusive ? order <= 0 : order < 0;
}

export function validateExtensionManifest(input: unknown): ExtensionValidation<ExtensionManifest> {
  const diagnostics = validateExtensionGrammar(input, "manifest");
  if (diagnostics.length) return { valid: false, diagnostics };
  const manifest = input as ExtensionManifest;
  const fail = (path: string, message: string) => diagnostics.push({ code: "extension.manifest", path, message });
  for (const [path, values] of [
    ["entries", manifest.entries],
    ["modules", manifest.modules],
    ["dependencies", manifest.dependencies],
  ] as const) {
    if (new Set(values.map((v) => v.id)).size !== values.length) fail(path, "Duplicate namespaced identity");
  }
  if (manifest.dependencies.some((d) => d.id === manifest.id))
    fail("dependencies", "Extension cannot depend on itself");
  const providers = manifest.providers ?? [];
  if (new Set(providers.map((p) => p.plugin.toLowerCase())).size !== providers.length)
    fail("providers", "Duplicate provider plugin");
  for (const provider of providers)
    if (provider.versions !== undefined && !admitsSomeVersion(provider.versions))
      fail(`providers.${provider.plugin}`, "Version range admits no version");
  const namespace = manifest.id.split(":")[0];
  const modules = new Set(manifest.modules.map((m) => m.id));
  for (const entry of manifest.entries) {
    if (entry.id.split(":")[0] !== namespace)
      fail(`entries.${entry.id}`, "Entry must use its extension publisher namespace");
    for (const error of validateEntry(entry, modules))
      diagnostics.push({ ...error, path: `entries.${entry.id}.${error.path}` });
    if (diagnostics.length >= EXTENSION_LIMITS.diagnostics) break;
  }
  return diagnostics.length
    ? { valid: false, diagnostics: diagnostics.slice(0, EXTENSION_LIMITS.diagnostics) }
    : { valid: true, value: manifest };
}

/** Shape + binding only. Artifact bytes/signature and publisher admission are host concerns. */
export function validateExtensionRelease(
  input: unknown,
  manifest: ExtensionManifest,
): ExtensionValidation<ExtensionRelease> {
  const diagnostics = validateExtensionGrammar(input, "release");
  if (diagnostics.length) return { valid: false, diagnostics };
  const release = input as ExtensionRelease;
  if (
    release.extension.id !== manifest.id ||
    release.extension.version !== manifest.version ||
    !manifest.targets.includes(release.target) ||
    release.manifestSha256 !== extensionDigest(manifest)
  )
    return {
      valid: false,
      diagnostics: [
        {
          code: "extension.release-binding",
          path: "$",
          message: "Release does not bind this manifest identity, version, target and digest",
        },
      ],
    };
  return { valid: true, value: release };
}
