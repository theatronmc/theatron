import type { extensionStandardSchema } from "./standard-schema";

type Definitions = typeof extensionStandardSchema.$defs;
type RequiredKeys<S> = S extends { required: readonly (infer K)[] } ? K : never;
/** Infer the public DTOs from the same grammar exported to JVM tooling. */
type Infer<S> = S extends { $ref: `#/$defs/${infer N extends keyof Definitions}` }
  ? Infer<Definitions[N]>
  : S extends { const: infer V }
    ? V
    : S extends { enum: readonly (infer V)[] }
      ? V
      : S extends { anyOf: readonly (infer V)[] }
        ? Infer<V>
        : S extends { type: "string" }
          ? string
          : S extends { type: "integer" }
            ? number
            : S extends { type: "boolean" }
              ? boolean
              : S extends { type: "array"; items: infer V }
                ? Infer<V>[]
                : S extends { type: "object"; properties: infer P }
                  ? { -readonly [K in keyof P as K extends RequiredKeys<S> ? K : never]: Infer<P[K]> } & {
                      -readonly [K in keyof P as K extends RequiredKeys<S> ? never : K]?: Infer<P[K]>;
                    }
                  : unknown;

export type ExtensionManifest = Infer<Definitions["manifest"]>;
export type ExtensionEntry = Infer<Definitions["entry"]>;
export type ExtensionConfiguration = Infer<Definitions["configuration"]>;
export type ExtensionSchemaNode = Infer<Definitions["schemaNode"]>;
export type ExtensionDataType = Infer<Definitions["dataType"]>;
export type ExtensionRelease = Infer<Definitions["release"]>;
export type ExtensionDiagnostic = { code: string; path: string; message: string; details?: Record<string, string> };
export type ExtensionValidation<T> = { valid: true; value: T } | { valid: false; diagnostics: ExtensionDiagnostic[] };

export type ExtensionGraph = Infer<Definitions["graph"]>;

export type ExtensionDependencyLock = Infer<Definitions["dependencyLock"]>;
export type CompiledExtensionGraph = Infer<Definitions["compiledGraph"]>;
export type FrozenExtensionResource = Infer<Definitions["frozenResource"]>;
export type PublishedExtensionLock = Infer<Definitions["publicationLock"]>;
export type PublishedExtensionGraph = Infer<Definitions["publishedGraph"]>;
