import type { ExtensionManifest, PublishedExtensionLock } from "./types";

/** Identifies the exact local jar a publication used. */
export type LocalExtensionPin = NonNullable<PublishedExtensionLock["localExtensions"]>[number];

/** The whole `theatron:` namespace belongs to first-party extensions; a local report may not use it. */
export const LOCAL_EXTENSION_RESERVED_NAMESPACE = "theatron";

/** Bounds of what a server may report about the extensions in its local folder. */
export const LOCAL_EXTENSION_LIMITS = {
  /** Extensions in one report, refused ones included. */
  extensions: 32,
  /** A manifest's canonical UTF-8 bytes, as the standard bounds `extension.json`. */
  manifestBytes: 1_048_576,
  /** All manifests of one report together: the engine's 2 MiB JSON body limit, less room for the rest of the report. */
  manifestTotalBytes: 2 * 1024 * 1024 - 64 * 1024,
  providerIssues: 16,
  skippedGraphs: 32,
  /** Per-extension states in one runtime observation. */
  reportedStates: 128,
} as const;

/** Where a server got an extension: distributed by the engine, or loaded from its own folder. */
export const EXTENSION_ORIGINS = ["first-party", "local"] as const;
export type ExtensionOrigin = (typeof EXTENSION_ORIGINS)[number];

/** Why a loaded extension does not run. */
export const EXTENSION_BLOCKED_REASONS = ["provider_missing", "provider_incompatible", "activation_failed"] as const;
export type ExtensionBlockedReason = (typeof EXTENSION_BLOCKED_REASONS)[number];

/** Why a server refused to load a jar from its local folder. */
export const LOCAL_EXTENSION_REFUSED_REASONS = [
  "duplicate_id",
  "reserved_id",
  "verification_failed",
  "dependency_unresolved",
  "dependency_cycle",
  "load_failed",
  "size_limit",
] as const;
export type LocalExtensionRefusedReason = (typeof LOCAL_EXTENSION_REFUSED_REASONS)[number];

export interface ExtensionProviderIssue {
  plugin: string;
  state: "missing" | "incompatible";
  /** The plugin's reported version, when it is installed but outside the range. */
  foundVersion?: string;
  /** The declared version range, if any. */
  required?: string;
}

/** One extension of a server's local folder, as the server reports it. Never a source of trust. */
export type LocalExtensionReport =
  | {
      id: string;
      state: "active" | "blocked";
      reason?: ExtensionBlockedReason;
      manifest: ExtensionManifest;
      manifestSha256: string;
      artifactSha256: string;
      providerIssues?: ExtensionProviderIssue[];
      /** Published graphs that do not run because of this extension: it is blocked, or differs from the publication's pin. */
      skippedGraphs?: string[];
    }
  | {
      id: string;
      state: "refused";
      reason: LocalExtensionRefusedReason;
    };

/** Replaces everything the engine knows about a server's local extensions. */
export interface LocalExtensionSync {
  protocol: 1;
  sessionId: string;
  extensions: LocalExtensionReport[];
}

export type LocalExtensionState = "active" | "blocked" | "refused" | "missing";

/** Availability as reported by a server, without the manifest or any installation authority. */
export interface LocalExtensionView {
  id: string;
  state: LocalExtensionState;
  reason: ExtensionBlockedReason | LocalExtensionRefusedReason | null;
  version: string | null;
  manifestSha256: string | null;
  artifactSha256: string | null;
  providerIssues: ExtensionProviderIssue[];
  skippedGraphs: string[];
  reportedAt: string;
}

/** The state of one extension on a server, as its latest report gives it. */
export interface ExtensionRuntimeState {
  id: string;
  origin: ExtensionOrigin;
  state: "active" | "blocked";
  reason?: ExtensionBlockedReason;
}

/** Flow Check problems for graphs that use an extension the server cannot run. */
export const EXTENSION_AVAILABILITY_CODES = {
  /** Loaded but not running; details name the reason and, for providers, the plugin and versions. */
  blocked: "extension.blocked",
  /** A jar in the server's local folder that the server refused to load. */
  refused: "extension.refused",
  /** The extension is no longer on the server. */
  missing: "extension.missing",
} as const;

export type ExtensionAvailabilityCode =
  (typeof EXTENSION_AVAILABILITY_CODES)[keyof typeof EXTENSION_AVAILABILITY_CODES];
