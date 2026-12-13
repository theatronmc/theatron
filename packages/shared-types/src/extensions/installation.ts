import type { ExtensionDependencyLock } from "./types";
import type { LocalExtensionView } from "./local-extensions";
import type { ExtensionRuntimeObservation } from "./observation";
export type { ExtensionDependencyLock } from "./types";

export interface DesiredExtensionInstallation {
  generation: number;
  lockDigest: string;
  lock: ExtensionDependencyLock;
  requestedAt: string;
}

/** A blocked lock remains inspectable so the runtime can report its generation accurately. */
export interface RuntimeDesiredExtensions {
  desired: DesiredExtensionInstallation | null;
  blockedReason: "target_mismatch" | "release_unavailable" | null;
}

export interface ExtensionInstallationView {
  desired: DesiredExtensionInstallation | null;
  local: {
    extensions: LocalExtensionView[];
    reportedAt: string | null;
  };
  runtime: {
    state:
      | ExtensionRuntimeObservation["state"]
      | "unobserved"
      | "stale"
      | "outdated";
    report: ExtensionRuntimeObservation | null;
    observedAt: string | null;
  };
}
