import type { ExtensionRuntimeState } from "./local-extensions";

export interface ExtensionRuntimeObservation {
  protocol: 1;
  sessionId: string;
  generation: number;
  lockDigest: string;
  sequence: number;
  state: "preparing" | "restart_required" | "blocked" | "ready";
  reason:
    | "none"
    | "artifact_unavailable"
    | "verification_failed"
    | "missing_module"
    | "activation_failed"
    | "restart_required";
  loaded: { releaseId: string; artifactSha256: string; manifestSha256: string }[];
  modules: { id: string; version: string }[];
  /** Why extensions are blocked by the Paper plugins they declare; present only on a ready or blocked report. At most 32. */
  providerIssues?: {
    releaseId: string;
    plugin: string;
    state: "missing" | "incompatible";
    /** The plugin's reported version, when it is installed but outside the range. */
    foundVersion?: string;
    /** The declared version range, if any. */
    required?: string;
  }[];
  /** Published graphs that do not run because they use a blocked extension's entries; present only on a ready or blocked report. At most 32. */
  skippedGraphs?: string[];
  /** Every extension the server loaded, first-party and local, with whether it runs. At most 128. */
  extensions?: ExtensionRuntimeState[];
}
