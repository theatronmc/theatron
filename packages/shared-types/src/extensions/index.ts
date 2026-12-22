export {
  extensionStandardSchema,
  EXTENSION_ID_PATTERN,
  EXACT_VERSION_PATTERN,
  TARGET_PATTERN,
  PROVIDER_PLUGIN_PATTERN,
  PROVIDER_VERSIONS_PATTERN,
  MAX_EXTENSION_PROVIDERS,
} from "./standard-schema";
export { canonicalExtensionJson, parseCanonicalExtensionJson, extensionDigest, EXTENSION_LIMITS } from "./canonical";
export { validateExtensionManifest, validateExtensionRelease, sameExtensionType } from "./manifest-validation";
export { validateExtensionConfiguration } from "./configuration-validation";
export type {
  ExtensionManifest,
  ExtensionEntry,
  ExtensionConfiguration,
  ExtensionSchemaNode,
  ExtensionDataType,
  ExtensionRelease,
  ExtensionDiagnostic,
  ExtensionValidation,
} from "./types";
export { validateExtensionEntryConfiguration } from "./entry-configuration";
export type {
  ExtensionDependencyLock,
  DesiredExtensionInstallation,
  RuntimeDesiredExtensions,
  ExtensionInstallationView,
} from "./installation";
export type { ExtensionRuntimeObservation } from "./observation";
export {
  LOCAL_EXTENSION_LIMITS,
  LOCAL_EXTENSION_REFUSED_REASONS,
  LOCAL_EXTENSION_RESERVED_NAMESPACE,
  EXTENSION_AVAILABILITY_CODES,
  EXTENSION_ORIGINS,
  EXTENSION_BLOCKED_REASONS,
  type ExtensionOrigin,
  type ExtensionBlockedReason,
  type LocalExtensionRefusedReason,
  type ExtensionProviderIssue,
  type LocalExtensionState,
  type LocalExtensionView,
  type LocalExtensionPin,
  type LocalExtensionReport,
  type LocalExtensionSync,
  type ExtensionRuntimeState,
  type ExtensionAvailabilityCode,
} from "./local-extensions";

export { validExtensionContractPins, type ExtensionContractPin } from "./contract-pins";
export type { ExtensionEntryPreflight } from "./entry-preflight";
export { EXTENSION_RUNTIME_ABI, EXTENSION_RUNTIME_ABI_BASELINE, SUPPORTED_EXTENSION_RUNTIME_ABIS } from "./runtime-abi";

export type { ExtensionGraph } from "./types";
export { validateExtensionGrammar } from "./grammar-validation";
export type { CompiledExtensionGraph, ExtensionGraphPreflight } from "./graph-preflight";
export {
  EXTENSION_GRAPH_RUNTIME_CAPABILITY,
  EXTENSION_GRAPH_RESOURCE_KIND,
  EXTENSION_LOCK_RESOURCE_KIND,
} from "./graph-publication";
export type {
  FrozenExtensionResource,
  ExtensionGraphPublicationLock,
  PublishedExtensionGraph,
} from "./graph-publication";

export { validateExtensionPublicationWire } from "./publication-validation";
export type { PublishedExtensionLock } from "./types";

export type { ExtensionNodeSummary, ExtensionNodeCatalog, SelectedExtensionEntry } from "./node-catalog";
export type { ExtensionResourceOption, ExtensionResourceCatalog, ExtensionResourceNames } from "./resource-catalog";

export { missingSuggestions } from "./configuration-defaults";
