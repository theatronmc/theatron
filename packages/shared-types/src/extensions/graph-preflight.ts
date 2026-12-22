import type { ExtensionDependencyLock } from "./installation";
import type { ExtensionDiagnostic, CompiledExtensionGraph } from "./types";
export type { CompiledExtensionGraph } from "./types";

export type ExtensionGraphPreflight = {
  kind: "graph-preflight";
  diagnostics: ExtensionDiagnostic[];
  identity: { generation: number; lockDigest: string; target: string; dependencyLock: ExtensionDependencyLock };
} & ({ valid: false } | { valid: true; compiled: CompiledExtensionGraph; graphSha256: string });
