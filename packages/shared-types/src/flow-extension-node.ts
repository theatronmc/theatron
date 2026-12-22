import { missingSuggestions } from "./extensions/configuration-defaults";
import { validateConfigurationDefinition } from "./extensions/configuration-validation";
import { canonicalExtensionJson } from "./extensions/canonical";
import { validateExtensionGrammar } from "./extensions/grammar-validation";
import type { ExtensionOrigin } from "./extensions/local-extensions";
import { EXTENSION_ID_PATTERN } from "./extensions/standard-schema";
import type { ExtensionDataType, ExtensionEntry } from "./extensions/types";
import type { FlowNodeCategory, FlowPageNodeSpec, FlowPortSpec, FlowValueType } from "./flow";
import { isFlowValueRef } from "./flow-values";
import { isRecord } from "./is-record";

export const EXTENSION_ENTRY_NODE_TYPE = "extension.entry" as const;

export type ExtensionEntryNodeRole = "event" | "action" | "condition" | "value";
export type ExtensionNodePlayerAttribution = "required" | "optional" | "none";
export type ExtensionEntryScopes = Array<"player" | "server">;

export function extensionEventPlayerAttribution(scopes: ExtensionEntryScopes): ExtensionNodePlayerAttribution {
  if (!scopes.includes("player")) return "none";
  return scopes.includes("server") ? "optional" : "required";
}

export interface ExtensionEntryNodePort {
  id: string;
  direction: "input" | "output";
  channel: "execution" | "condition" | "value";
  type?: ExtensionDataType;
  literalField?: string;
  context?: string;
  label: string;
}

export interface ExtensionEntryNodeInput {
  kind: "event" | "context";
  key: string;
}

/**
 * An input takes its value from a wire, a typed value in `configuration` (its literal
 * field) or, through `inputs`, from the event; exactly one of them.
 */
export interface ExtensionEntryNodeConfig {
  label: string;
  extensionId: string;
  entryId: string;
  revision: number;
  entrySha256: string;
  origin: ExtensionOrigin;
  scopes: ExtensionEntryScopes;
  configuration: Record<string, unknown>;
  ports: ExtensionEntryNodePort[];
  inputs?: Record<string, ExtensionEntryNodeInput>;
}

export interface FlowPageExtensionCatalogItem {
  extensionId: string;
  extensionTitle: string;
  extensionVersion: string;
  origin: ExtensionOrigin;
  releaseId: string | null;
  entryId: string;
  label: string;
  description: string;
  revision: number;
  entrySha256: string;
  role: ExtensionEntryNodeRole;
  scopes: ExtensionEntryScopes;
  playerAttribution?: ExtensionNodePlayerAttribution;
  /**
   * True when the entry acts on a player and has no server scope: a page that places it must start
   * from an event that always has a player.
   */
  requiresPlayerEvent: boolean;
  ports: ExtensionEntryNodePort[];
  configuration: ExtensionEntry["configuration"];
  presentation: ExtensionEntry["presentation"];
}

export interface FlowPageExtensionCatalog {
  generation: number;
  lockDigest: string;
  target: string;
  entries: FlowPageExtensionCatalogItem[];
  /** Pass it back with `lockDigest` to read the next page; null on the last one. */
  nextCursor: string | null;
}

export function extensionEntryNodeConfigFromCatalogItem(
  item: FlowPageExtensionCatalogItem,
  label?: string,
): ExtensionEntryNodeConfig {
  const nodes = new Map(item.configuration.nodes.map((node) => [node.id, node]));
  const root = nodes.get(item.configuration.root);
  const configuration: Record<string, unknown> =
    root?.kind === "object" && isRecord(root.default) ? structuredClone(root.default) : {};
  if (root?.kind === "object") {
    const required = new Set(root.fields.filter((field) => field.required).map((field) => field.key));
    for (const [key, value] of Object.entries(missingSuggestions(root, configuration, nodes)))
      if (required.has(key)) configuration[key] = structuredClone(value);
  }
  return {
    label: label ?? item.label,
    extensionId: item.extensionId,
    entryId: item.entryId,
    revision: item.revision,
    entrySha256: item.entrySha256,
    origin: item.origin,
    scopes: [...item.scopes],
    configuration,
    ports: structuredClone(item.ports),
  };
}

export function extensionEntryNodeCategory(role: ExtensionEntryNodeRole): FlowNodeCategory {
  return role === "value" ? "data" : role;
}

export function isExtensionDataInput(port: ExtensionEntryNodePort): boolean {
  return port.direction === "input" && port.channel !== "execution";
}

export type ExtensionEventInputKind = "string" | "integer" | "decimal" | "boolean";

export function extensionEventInputKind(port: ExtensionEntryNodePort): ExtensionEventInputKind | undefined {
  if (!isExtensionDataInput(port)) return undefined;
  if (port.channel === "condition") return "boolean";
  const kind = port.type?.kind;
  return kind === "string" || kind === "integer" || kind === "decimal" ? kind : undefined;
}

export interface ExtensionEntryNodeIssue {
  path: string;
  message: string;
}

const CONFIG_KEYS = [
  "label",
  "extensionId",
  "entryId",
  "revision",
  "entrySha256",
  "origin",
  "scopes",
  "configuration",
  "ports",
  "inputs",
] as const;
const PORT_KEYS = ["id", "direction", "channel", "type", "literalField", "context", "label"] as const;
const MAX_PORTS = 64;
const LABEL_MAX = 160;
const ID_PATTERN = new RegExp(EXTENSION_ID_PATTERN, "u");
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const REFERENCE_VALUE_TYPES: Readonly<Record<string, FlowValueType>> = {
  "theatron:player": "player",
  "theatron:npc": "npc",
  "theatron:region": "region",
  "theatron:world-point": "point",
};

function flowValueTypeForExtensionType(type: ExtensionDataType): FlowValueType {
  switch (type.kind) {
    case "boolean":
      return "boolean";
    case "integer":
      return "integer";
    case "decimal":
      return "number";
    case "string":
      return "string";
    case "reference":
      return (type.target && REFERENCE_VALUE_TYPES[type.target]) || "any";
    default:
      return "any";
  }
}

export function flowPortForExtensionPort(port: ExtensionEntryNodePort): FlowPortSpec {
  const base = {
    id: port.id,
    label: port.label,
    direction: port.direction,
  } as const;
  if (port.channel === "execution")
    return {
      ...base,
      kind: "execution",
      valueType: "flow",
      ...(port.direction === "input" ? { required: true } : {}),
      multiple: true,
    };
  const dataType = port.type ? flowValueTypeForExtensionType(port.type) : "any";
  const valueType = port.channel === "condition" ? "boolean" : dataType;
  return {
    ...base,
    kind: port.channel === "condition" ? "condition" : "data",
    valueType,
    ...(valueType === "any" && port.type ? { extensionType: port.type } : {}),
    ...(port.direction === "output" ? { multiple: true } : {}),
  };
}

export function extensionEntrySnapshotPorts(
  entry: Pick<ExtensionEntry, "ports" | "presentation">,
): ExtensionEntryNodePort[] {
  const labels = new Map((entry.presentation.ports ?? []).map((port) => [port.port, port.label]));
  return entry.ports.map((port) => ({
    id: port.id,
    direction: port.direction,
    channel: port.channel,
    ...(port.type ? { type: port.type } : {}),
    ...(port.literalField ? { literalField: port.literalField } : {}),
    ...(port.context ? { context: port.context } : {}),
    label: labels.get(port.id) ?? port.id,
  }));
}

export function extensionEntryNodeRole(ports: readonly ExtensionEntryNodePort[]): ExtensionEntryNodeRole | undefined {
  if (ports.some((port) => port.direction === "input" && port.channel === "execution")) return "action";
  const outputs = ports.filter((port) => port.direction === "output");
  if (outputs.length === ports.length && outputs.some((port) => port.channel === "execution")) return "event";
  const output = outputs[0];
  return outputs.length === 1 && output?.channel !== "execution" ? output?.channel : undefined;
}

export function extensionEntryNodeConfigIssues(config: Record<string, unknown>): ExtensionEntryNodeIssue[] {
  const issues: ExtensionEntryNodeIssue[] = [];
  const fail = (path: string, message: string) => issues.push({ path, message });
  for (const key of Object.keys(config))
    if (!(CONFIG_KEYS as readonly string[]).includes(key))
      fail(key, "This setting does not belong to an extension node.");
  boundedLabel(config.label, "label", fail);
  for (const key of ["extensionId", "entryId"] as const)
    if (typeof config[key] !== "string" || !ID_PATTERN.test(config[key]))
      fail(key, "The extension identity is not valid.");
  if (!Number.isInteger(config.revision) || (config.revision as number) < 1 || (config.revision as number) > 1_000_000)
    fail("revision", "The entry revision must be a positive integer.");
  if (typeof config.entrySha256 !== "string" || !SHA256_PATTERN.test(config.entrySha256))
    fail("entrySha256", "The entry digest must be a lowercase SHA-256.");
  if (config.origin !== "first-party" && config.origin !== "local")
    fail("origin", "The extension origin must be first-party or local.");
  if (
    !Array.isArray(config.scopes) ||
    config.scopes.length < 1 ||
    config.scopes.length > 2 ||
    config.scopes.some((scope) => scope !== "player" && scope !== "server") ||
    new Set(config.scopes).size !== config.scopes.length
  ) {
    fail("scopes", "The entry must declare distinct player or server scopes.");
  }
  if (!isRecord(config.configuration)) {
    fail("configuration", "The entry configuration must be an object.");
  } else {
    try {
      canonicalExtensionJson(config.configuration);
    } catch {
      fail("configuration", "The entry configuration must be plain JSON.");
    }
  }
  if (!Array.isArray(config.ports) || config.ports.length > MAX_PORTS) {
    fail("ports", `The entry snapshot holds at most ${MAX_PORTS} ports.`);
    return issues;
  }
  const ids = new Set<string>();
  const ports: ExtensionEntryNodePort[] = [];
  for (const [index, port] of config.ports.entries()) {
    const found = portIssues(port, `ports.${index}`);
    issues.push(...found);
    if (found.length) continue;
    const typed = port as ExtensionEntryNodePort;
    if (ids.has(typed.id)) fail(`ports.${index}.id`, "A port identity must be unique in the node.");
    ids.add(typed.id);
    ports.push(typed);
  }
  if (ports.length === config.ports.length && !issues.length) {
    const role = extensionEntryNodeRole(ports);
    if (!role) fail("ports", "The ports must describe an event, action, condition, or value entry.");
  }
  if (config.inputs !== undefined) inputIssues(config, ports, fail);
  return issues;
}

function inputIssues(
  config: Record<string, unknown>,
  ports: readonly ExtensionEntryNodePort[],
  fail: (path: string, message: string) => unknown,
): void {
  if (!isRecord(config.inputs)) {
    fail("inputs", "The event inputs must be an object.");
    return;
  }
  for (const [portId, source] of Object.entries(config.inputs)) {
    const port = ports.find((candidate) => candidate.id === portId && isExtensionDataInput(candidate));
    if (!port)
      fail(`inputs.${portId}`, "Only a value or condition input of this node can take a value from the event.");
    else if (!isFlowValueRef(source) || (source.kind !== "event" && source.kind !== "context"))
      fail(`inputs.${portId}`, "The input must name a value of the event.");
    else if (
      port.literalField !== undefined &&
      isRecord(config.configuration) &&
      Object.hasOwn(config.configuration, port.literalField)
    )
      fail(
        `inputs.${portId}`,
        "This input already has a typed value: keep either the typed value or the value from the event.",
      );
  }
}

function boundedLabel(value: unknown, path: string, fail: (path: string, message: string) => unknown): void {
  if (typeof value !== "string" || !value.trim() || [...value].length > LABEL_MAX)
    fail(path, `A label of 1–${LABEL_MAX} characters is required.`);
}

function portIssues(value: unknown, path: string): ExtensionEntryNodeIssue[] {
  if (!isRecord(value)) return [{ path, message: "A port snapshot must be an object." }];
  const issues: ExtensionEntryNodeIssue[] = [];
  const fail = (at: string, message: string) => issues.push({ path: `${path}${at}`, message });
  for (const key of Object.keys(value))
    if (!(PORT_KEYS as readonly string[]).includes(key))
      fail(`.${key}`, "This setting does not belong to a port snapshot.");
  boundedLabel(value.label, `${path}.label`, (at, message) => issues.push({ path: at, message }));
  const declared = { ...value };
  delete declared.label;
  for (const found of validateExtensionGrammar(declared, "port")) fail(found.path.replace(/^\$/, ""), found.message);
  if (issues.length) return issues;
  const port = value as unknown as ExtensionEntryNodePort;
  if ((port.channel === "execution") !== (port.type === undefined))
    fail(".type", "Execution ports are untyped; condition and value ports require a type.");
  if (port.channel === "condition" && port.type?.kind !== "boolean")
    fail(".type", "A condition port carries a boolean.");
  if (port.literalField !== undefined && port.direction !== "input")
    fail(".literalField", "Only an input can bind a literal field.");
  if (port.literalField !== undefined && port.channel === "execution")
    fail(".literalField", "An execution port cannot bind a literal field.");
  if (port.type?.kind === "structured" && port.type.schema) {
    for (const found of validateConfigurationDefinition(port.type.schema)) fail(".type", found.message);
  } else if (
    port.type &&
    (port.type.target !== undefined || port.type.schema !== undefined) !==
      ["reference", "structured"].includes(port.type.kind)
  )
    fail(".type", "Only references name a target and only structures a schema.");
  if (port.type?.kind === "structured" && !port.type.schema) fail(".type", "A structured type requires its schema.");
  return issues;
}

export function extensionEntryNodeConfig(config: Record<string, unknown>): ExtensionEntryNodeConfig | undefined {
  return extensionEntryNodeConfigIssues(config).length ? undefined : (config as unknown as ExtensionEntryNodeConfig);
}

export function extensionEntryNodePort(
  config: Record<string, unknown>,
  portId: string,
  direction?: ExtensionEntryNodePort["direction"],
): ExtensionEntryNodePort | undefined {
  return extensionEntryNodeConfig(config)?.ports.find(
    (port) => port.id === portId && (direction === undefined || port.direction === direction),
  );
}

export function extensionEntryNodeSpec(config: Record<string, unknown>): FlowPageNodeSpec | undefined {
  const snapshot = extensionEntryNodeConfig(config);
  const role = snapshot && extensionEntryNodeRole(snapshot.ports);
  if (!snapshot || !role) return undefined;
  return {
    type: EXTENSION_ENTRY_NODE_TYPE,
    label: snapshot.label,
    hint: `Runs ${snapshot.entryId} from ${snapshot.extensionId}.`,
    category: extensionEntryNodeCategory(role),
    scopes: ["global"],
    ports: snapshot.ports.map(flowPortForExtensionPort),
    defaultConfig: snapshot as unknown as Record<string, unknown>,
  };
}
