export type JsonSchema = Record<string, unknown>;

export type FieldBase = "string" | "number" | "integer" | "boolean" | "enum" | "object" | "json";

export interface FieldModel {
  key: string;
  title: string;
  description?: string;
  base: FieldBase;
  enumValues?: string[];
  /** Recognized from a nullable union branch. */
  nullable: boolean;
  hasDefault: boolean;
  default?: unknown;
  /** Real numeric bounds only — sentinels stripped. */
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  pattern?: string;
  properties?: FieldModel[];
  enumLabels?: Record<string, string>;
  control?: FieldControlKind;
  visibleWhen?: FieldVisibility;
  placeholder?: string;
  suffix?: string;
  warning?: string;
  nullableLabel?: string;
  numberLabels?: Record<string, string>;
}

export type FieldControlKind = "item" | "item-list" | "minecraft-time" | "number-select" | "range" | "role-multiselect";

export type FieldVisibility = {
  key: string;
  equals?: unknown;
  oneOf?: unknown[];
};

export interface FieldPresentation {
  label?: string;
  enumLabels?: Record<string, string>;
  control?: FieldControlKind;
  visibleWhen?: FieldVisibility;
  help?: string;
  placeholder?: string;
  suffix?: string;
  warning?: string;
  nullableLabel?: string;
  numberLabels?: Record<string, string>;
}

export interface FormPresentation {
  fields?: Record<string, FieldPresentation>;
  emptyState?: string;
}

/** zod writes "no bound" as ±(2^53 − 1). Treat anything at that magnitude as absent. */
const NO_BOUND = Number.MAX_SAFE_INTEGER;
function realBound(n: unknown): number | undefined {
  if (typeof n !== "number" || !Number.isFinite(n)) return undefined;
  if (Math.abs(n) >= NO_BOUND) return undefined;
  return n;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function unwrapNullable(raw: JsonSchema): { inner: JsonSchema; nullable: boolean } {
  const union = raw.anyOf ?? raw.oneOf;
  const branches = asArray(union) as JsonSchema[];
  if (branches.length === 0) return { inner: raw, nullable: false };

  const nullBranch = branches.some((b) => b?.type === "null" || (b && "const" in b && b.const === null));
  const rest = branches.filter((b) => b?.type !== "null" && !(b && "const" in b && b.const === null));
  // Preserve the union's default when unwrapping its single non-null branch.
  const [only] = rest;
  const inner = rest.length === 1 && only ? { ...only, default: raw.default ?? only.default } : raw;
  return { inner, nullable: nullBranch };
}

/** `startingWorldKey` -> "Starting world key". Best-effort: schemas often have no titles. */
function humanise(key: string): string {
  const mapped = FIELD_LABELS[key] ?? FIELD_LABELS[key.toLowerCase()];
  if (mapped) return mapped;
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const FIELD_LABELS: Record<string, string> = {
  animal: "Animal",
  count: "Count",
  canBreed: "Can breed",
  canbreed: "Can breed",
  roams: "Roams freely",
  radius: "Radius",
  range: "Range",
  chance: "Chance",
  probability: "Probability",
  cooldown: "Cooldown",
  cooldownTicks: "Cooldown",
  duration: "Duration",
  durationTicks: "Duration",
  periodTicks: "Interval",
  message: "Message",
  command: "Command",
  executeAs: "Execute as",
  operation: "Operation",
  target: "Target",
  filter: "Who can trigger it",
  traitRef: "Trait",
  movementPolicy: "Movement during the branch",
  npcRef: "NPC",
  trigger: "Event",
  item: "Item",
  itemId: "Item",
  material: "Material",
  amount: "Amount",
  value: "Value",
  name: "Name",
  label: "Label",
  enabled: "Enabled",
  spawn: "Spawn",
  location: "Location",
  world: "World",
  x: "X",
  y: "Y",
  z: "Z",
};

export function knownFieldLabel(key: string): string | undefined {
  return FIELD_LABELS[key] ?? FIELD_LABELS[key.toLowerCase()];
}

export function modelField(key: string, raw: JsonSchema): FieldModel {
  const { inner, nullable } = unwrapNullable(raw);
  const description = typeof inner.description === "string" ? inner.description : undefined;
  const hasDefault = "default" in raw || "default" in inner;
  const def = "default" in raw ? raw.default : inner.default;

  const common = {
    key,
    title: humanise(key),
    description,
    nullable,
    hasDefault,
    default: def,
  };

  if (Array.isArray(inner.enum)) {
    return { ...common, base: "enum", enumValues: inner.enum.map(String) };
  }

  const type = inner.type;
  if (type === "boolean") return { ...common, base: "boolean" };
  if (type === "integer" || type === "number") {
    return {
      ...common,
      base: type,
      min: realBound(inner.minimum),
      max: realBound(inner.maximum),
      step: realBound(inner.multipleOf),
    };
  }
  if (type === "string") {
    return {
      ...common,
      base: "string",
      pattern: typeof inner.pattern === "string" ? inner.pattern : undefined,
      maxLength: realBound(inner.maxLength),
    };
  }
  if (type === "object" && inner.properties && typeof inner.properties === "object") {
    const props = inner.properties as Record<string, JsonSchema>;
    return {
      ...common,
      base: "object",
      properties: Object.entries(props).map(([k, v]) => modelField(k, v)),
    };
  }

  return { ...common, base: "json" };
}

/** The top-level fields of a kind's schema, in declaration order. */
export function modelSchema(schema: JsonSchema, presentation?: FormPresentation): FieldModel[] {
  const props = (schema.properties ?? {}) as Record<string, JsonSchema>;
  return Object.entries(props).map(([k, v]) => {
    const field = modelField(k, v);
    const presented = presentation?.fields?.[k];
    if (!presented) return field;
    return {
      ...field,
      ...(presented.label ? { title: presented.label } : {}),
      ...(presented.enumLabels ? { enumLabels: presented.enumLabels } : {}),
      ...(presented.control ? { control: presented.control } : {}),
      ...(presented.visibleWhen ? { visibleWhen: presented.visibleWhen } : {}),
      ...(presented.help ? { description: presented.help } : {}),
      ...(presented.placeholder ? { placeholder: presented.placeholder } : {}),
      ...(presented.suffix ? { suffix: presented.suffix } : {}),
      ...(presented.warning ? { warning: presented.warning } : {}),
      ...(presented.nullableLabel ? { nullableLabel: presented.nullableLabel } : {}),
      ...(presented.numberLabels ? { numberLabels: presented.numberLabels } : {}),
    };
  });
}

/** Seeds nested schema defaults. Fields without defaults stay absent for Engine validation. */
export function buildInitialValue(schema: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of modelSchema(schema)) {
    if (f.base === "object" && f.properties) {
      out[f.key] =
        f.hasDefault && f.default !== null && f.default !== undefined ? f.default : buildInitialValue(rawOf(f));
    } else if (f.hasDefault) {
      out[f.key] = f.default;
    }
  }
  return out;
}

function rawOf(f: FieldModel): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  for (const p of f.properties ?? []) properties[p.key] = miniSchema(p);
  return { type: "object", properties };
}

function miniSchema(f: FieldModel): JsonSchema {
  const s: JsonSchema = {};
  if (f.hasDefault) s.default = f.default;
  if (f.base === "enum") {
    s.type = "string";
    s.enum = f.enumValues;
  } else if (f.base === "object") {
    return rawOf(f);
  } else if (f.base !== "json") {
    s.type = f.base;
  }
  return f.nullable ? { anyOf: [s, { type: "null" }], default: f.default } : s;
}

/** Drops undefined fields recursively and preserves explicitly authored nulls. */
export function cleanBody(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      out[k] = cleanBody(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function itemListValue(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function addItemListValue(current: string[], key: string): string[] {
  return current.includes(key) ? current : [...current, key];
}

export function removeItemListValue(current: string[], key: string): string[] {
  return current.filter((item) => item !== key);
}

/** @public */
export function inspectPresentation(fields: FieldModel[]): string[] {
  const issues: string[] = [];
  const inspect = (field: FieldModel, path: string) => {
    if (field.base === "json" && !field.control) {
      issues.push(`${path} uses the raw JSON control`);
    }
    if (field.base === "enum") {
      const missing = (field.enumValues ?? []).filter((value) => !field.enumLabels?.[value]);
      if (missing.length) issues.push(`${path} has no label for: ${missing.join(", ")}`);
    }
    for (const child of field.properties ?? []) inspect(child, `${path}.${child.key}`);
  };
  for (const field of fields) inspect(field, field.key);
  return issues;
}
