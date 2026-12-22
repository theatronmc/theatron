import { SUPPORTED_EXTENSION_RUNTIME_ABIS } from "./runtime-abi";
import { LOCAL_EXTENSION_LIMITS } from "./local-extensions";
/** Also the grammar of every other contract that names an extension, an exact version or a target (Commerce requirements). */
export const EXTENSION_ID_PATTERN = "^[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}$";
export const EXACT_VERSION_PATTERN = "^(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})$";
export const TARGET_PATTERN = "^paper-[0-9]+(\\.[0-9]+){1,2}$";
const PLUGIN_VERSION = "(0|[1-9][0-9]{0,8})(\\.(0|[1-9][0-9]{0,8})){0,3}";
/** A Paper plugin name, as a manifest's `providers` declare it. */
export const PROVIDER_PLUGIN_PATTERN = "^[A-Za-z0-9_.-]{1,64}$";
/**
 * A provider plugin version range: `<min>..` (open-ended), `<min>..<<max>` (max exclusive) or
 * `<min>..<=<max>` (max inclusive). Versions are dotted numeric with one to four components.
 */
export const PROVIDER_VERSIONS_PATTERN = `^${PLUGIN_VERSION}\\.\\.(<=?${PLUGIN_VERSION})?$`;
/** At most this many provider plugins per manifest. */
export const MAX_EXTENSION_PROVIDERS = 16;

/** Authoritative v1 wire grammar. JSON export and TS types derive from this value. */
const id = { type: "string", pattern: EXTENSION_ID_PATTERN, maxLength: 128 } as const;
const key = { type: "string", pattern: "^[a-z][a-zA-Z0-9_]{0,63}$", maxLength: 64 } as const;
const version = { type: "string", pattern: EXACT_VERSION_PATTERN, maxLength: 20 } as const;
const text = { type: "string", maxLength: 2048 } as const;
const label = { type: "string", minLength: 1, maxLength: 160 } as const;
const integer = { type: "integer", minimum: -9007199254740991, maximum: 9007199254740991 } as const;
const ref = <N extends string>(name: N) => ({ $ref: `#/$defs/${name}` as const });
const list = <S>(items: S, maxItems = 256) => ({ type: "array", items, maxItems }) as const;
const object = <const P, const K extends readonly (keyof P)[]>(properties: P, required: K) =>
  ({ type: "object", properties, required, additionalProperties: false }) as const;
const kind = <K extends string | number>(value: K) => ({ const: value }) as const;
const choices = <const T extends readonly string[]>(values: T) => ({ enum: values }) as const;
const decimal = { type: "string", pattern: "^-?(0|[1-9][0-9]{0,17})(\\.[0-9]{1,9})?$", maxLength: 29 } as const;
const pin = object({ id, version }, ["id", "version"]);
const sha256 = { type: "string", pattern: "^[a-f0-9]{64}$" } as const;
const uuid = {
  type: "string",
  pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$",
} as const;
const target = { type: "string", pattern: TARGET_PATTERN, maxLength: 32 } as const;
const common = { id: key, default: {} } as const;

export const extensionStandardSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "urn:theatron:extension-standard:1",
  $defs: {
    resourceKey: { type: "string", pattern: "^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,511}$", maxLength: 512 },
    dataType: object(
      {
        kind: choices(["boolean", "integer", "decimal", "string", "reference", "structured"]),
        target: id,
        schema: ref("configuration"),
      },
      ["kind"],
    ),
    schemaNode: {
      anyOf: [
        object({ ...common, kind: kind("boolean") }, ["id", "kind"]),
        object({ ...common, kind: kind("integer"), minimum: integer, maximum: integer }, ["id", "kind"]),
        object({ ...common, kind: kind("decimal"), minimum: decimal, maximum: decimal }, ["id", "kind"]),
        object({ ...common, kind: kind("string"), maxLength: { type: "integer", minimum: 1, maximum: 16384 } }, [
          "id",
          "kind",
          "maxLength",
        ]),
        object({ ...common, kind: kind("enum"), values: { ...list(label, 128), minItems: 1, uniqueItems: true } }, [
          "id",
          "kind",
          "values",
        ]),
        object({ ...common, kind: kind("reference"), target: id }, ["id", "kind", "target"]),
        object(
          { ...common, kind: kind("list"), items: key, maxItems: { type: "integer", minimum: 0, maximum: 1024 } },
          ["id", "kind", "items", "maxItems"],
        ),
        object(
          {
            ...common,
            kind: kind("object"),
            fields: list(object({ key, schema: key, required: { type: "boolean" } }, ["key", "schema", "required"])),
          },
          ["id", "kind", "fields"],
        ),
        object(
          {
            ...common,
            kind: kind("choice"),
            variants: { ...list(object({ key, schema: key }, ["key", "schema"]), 64), minItems: 1 },
          },
          ["id", "kind", "variants"],
        ),
      ],
    },
    configuration: object({ root: key, nodes: { ...list(ref("schemaNode")), minItems: 1 } }, ["root", "nodes"]),
    context: object({ key: id, type: ref("dataType") }, ["key", "type"]),
    port: object(
      {
        id: key,
        direction: choices(["input", "output"]),
        channel: choices(["execution", "condition", "value"]),
        type: ref("dataType"),
        context: id,
        literalField: key,
      },
      ["id", "direction", "channel"],
    ),
    lifecycle: object(
      {
        mode: choices(["occurrence", "evaluation", "action", "managed"]),
        thread: choices(["server", "async", "pure"]),
        effect: choices(["none", "ephemeral", "idempotent", "at-most-once"]),
        contract: id,
        maxInstances: { type: "integer", minimum: 1, maximum: 10000 },
      },
      ["mode", "thread", "effect", "contract", "maxInstances"],
    ),
    // Field binding uses a schema-node ID + field key, never executable accessors or URLs.
    control: object(
      {
        schema: key,
        field: key,
        label,
        widget: choices(["text", "number", "toggle", "select", "resource", "group", "list", "choice"]),
        help: text,
        unit: label,
        visibleWhen: object({ field: key, equals: { anyOf: [{ type: "boolean" }, integer, text] } }, [
          "field",
          "equals",
        ]),
      },
      ["schema", "field", "label", "widget"],
    ),
    constraint: object(
      {
        schema: key,
        left: key,
        operator: choices(["less-or-equal", "equal", "requires"]),
        right: key,
        message: label,
      },
      ["schema", "left", "operator", "right", "message"],
    ),
    entry: object(
      {
        id,
        revision: { type: "integer", minimum: 1, maximum: 1000000 },
        family: choices(["event", "condition", "action", "value", "behavior"]),
        scopes: { ...list(choices(["server", "player", "group", "entity"]), 4), minItems: 1, uniqueItems: true },
        configuration: ref("configuration"),
        ports: list(ref("port"), 64),
        consumes: list(ref("context"), 64),
        produces: list(ref("context"), 64),
        lifecycle: ref("lifecycle"),
        constraints: list(ref("constraint"), 64),
        presentation: object(
          {
            label,
            description: text,
            controls: list(ref("control")),
            guide: id,
            ports: list(object({ port: key, label, help: text }, ["port", "label"]), 64),
            variants: list(object({ schema: key, variant: key, label, help: text }, ["schema", "variant", "label"])),
            enumValues: list(object({ schema: key, value: label, label }, ["schema", "value", "label"])),
          },
          ["label", "description", "controls"],
        ),
      },
      [
        "id",
        "revision",
        "family",
        "scopes",
        "configuration",
        "ports",
        "consumes",
        "produces",
        "lifecycle",
        "constraints",
        "presentation",
      ],
    ),
    manifest: object(
      {
        protocol: kind(1),
        id,
        version,
        targets: {
          ...list({ type: "string", pattern: "^paper-[0-9]+(\\.[0-9]+){1,2}$", maxLength: 32 }, 32),
          minItems: 1,
          uniqueItems: true,
        },
        modules: { ...list(pin, 64), minItems: 1 },
        dependencies: list(pin, 64),
        entries: { ...list(ref("entry"), 512), minItems: 1 },
        providers: list(
          object(
            {
              plugin: { type: "string", pattern: PROVIDER_PLUGIN_PATTERN, maxLength: 64 },
              versions: { type: "string", pattern: PROVIDER_VERSIONS_PATTERN, maxLength: 64 },
            },
            ["plugin"],
          ),
          MAX_EXTENSION_PROVIDERS,
        ),
      },
      ["protocol", "id", "version", "targets", "modules", "dependencies", "entries"],
    ),
    graphEndpoint: object({ node: key, port: key }, ["node", "port"]),
    graph: object(
      {
        protocol: kind(1),
        scope: choices(["player", "server"]),
        nodes: {
          ...list(
            object(
              { id: key, entryId: id, revision: { type: "integer", minimum: 1, maximum: 1000000 }, configuration: {} },
              ["id", "entryId", "revision", "configuration"],
            ),
            256,
          ),
        },
        edges: list(object({ from: ref("graphEndpoint"), to: ref("graphEndpoint") }, ["from", "to"]), 1024),
      },
      ["protocol", "scope", "nodes", "edges"],
    ),
    compiledGraph: object(
      {
        protocol: kind(1),
        scope: choices(["player", "server"]),
        executionOrder: { ...list(key, 256), minItems: 1, uniqueItems: true },
        nodes: {
          ...list(
            object(
              {
                id: key,
                entryId: id,
                revision: { type: "integer", minimum: 1, maximum: 1000000 },
                configuration: {},
                entrySha256: sha256,
                execution: {
                  ...list(object({ output: key, node: key, input: key }, ["output", "node", "input"]), 1024),
                  uniqueItems: true,
                },
                inputs: list(object({ context: id, node: key, output: key }, ["context", "node", "output"]), 64),
              },
              ["id", "entryId", "revision", "configuration", "entrySha256", "execution", "inputs"],
            ),
            256,
          ),
          minItems: 1,
        },
      },
      ["protocol", "scope", "executionOrder", "nodes"],
    ),
    dependencyLock: object(
      {
        protocol: kind(1),
        target,
        roots: { ...list(uuid, 128), uniqueItems: true },
        releases: list(
          object({ releaseId: uuid, extensionId: id, version, manifestSha256: sha256, artifactSha256: sha256 }, [
            "releaseId",
            "extensionId",
            "version",
            "manifestSha256",
            "artifactSha256",
          ]),
          128,
        ),
        modules: list(pin, 128),
      },
      ["protocol", "target", "roots", "releases", "modules"],
    ),
    frozenResource: object({ kind: id, key: ref("resourceKey"), sha256 }, ["kind", "key", "sha256"]),
    publicationLock: object(
      {
        protocol: kind(1),
        runtimeAbi: { enum: SUPPORTED_EXTENSION_RUNTIME_ABIS },
        dependencyLock: ref("dependencyLock"),
        resources: list(ref("frozenResource"), 128),
        lockSha256: sha256,
        localExtensions: {
          ...list(
            object({ origin: kind("local"), id, version, manifestSha256: sha256, artifactSha256: sha256 }, [
              "origin",
              "id",
              "version",
              "manifestSha256",
              "artifactSha256",
            ]),
            LOCAL_EXTENSION_LIMITS.extensions,
          ),
          minItems: 1,
        },
      },
      ["protocol", "runtimeAbi", "dependencyLock", "resources", "lockSha256"],
    ),
    publishedGraph: object(
      { protocol: kind(1), lockSha256: sha256, graphSha256: sha256, compiled: ref("compiledGraph") },
      ["protocol", "lockSha256", "graphSha256", "compiled"],
    ),
    // Outside the JAR. The manifest never contains its own artifact digest.
    release: object(
      {
        protocol: kind(1),
        extension: pin,
        target: { type: "string", pattern: "^paper-[0-9]+(\\.[0-9]+){1,2}$", maxLength: 32 },
        manifestSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
        artifactSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
        provenance: object(
          { publisher: id, sourceRevision: { type: "string", pattern: "^([a-f0-9]{40}|[a-f0-9]{64})$" } },
          ["publisher", "sourceRevision"],
        ),
      },
      ["protocol", "extension", "target", "manifestSha256", "artifactSha256", "provenance"],
    ),
  },
  $ref: "#/$defs/manifest",
} as const;
